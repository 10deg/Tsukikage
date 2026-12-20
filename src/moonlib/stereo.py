"""Terrain stereograms in a single, rectified local orthographic frame."""
from __future__ import annotations

import math

import numpy as np

from .errors import MoonlibError
from .moonview import _occlusion, _rolled_basis, _tangent_basis, _terrain_source_name, _tile_window


def _surface(terrain, lon, lat, roll, width, height, step, pad, check, arc=None, height_scale=1):
    """Intersect the DEM in strips, retaining the curvature of the Moon."""
    radius = terrain.reference_radius_km
    c, s = math.cos(lat), math.sin(lat)
    cr, sr = math.cos(roll), math.sin(roll)
    level = terrain.dem.level_for_ground_scale(step)
    alb_level = terrain.albedo.level_for_ground_scale(step) if terrain.albedo is not None else 0
    u = (np.arange(-pad, width + pad) + 0.5 - width / 2) * step
    v = (height / 2 - np.arange(height) - 0.5) * step
    if arc is not None:
        # Cylindrical coordinates around the horizontal screen axis. Each
        # meridian stays in one screen column, even beyond the horizon.
        height = len(arc)
        v = arc / radius
    depth = np.empty((height, len(u)), np.float32)
    albedo = np.full_like(depth, 0.5)
    for start in range(0, height, 96):
        check()
        rows = slice(start, start + 96)
        t = v[rows, None]
        if arc is None:
            x, y = cr * u - sr * t, sr * u + cr * t
            r2 = x*x + y*y
        else:
            st, ct = np.sin(t), np.cos(t)
            r2 = u*u
        rho = np.sqrt(radius**2 - r2)
        for _ in range(3):
            z = rho
            if arc is not None:
                north, z = rho * st, rho * ct
                x, y = cr * u - sr * north, sr * u + cr * north
            a = z*c - y*s
            lam = lon + np.degrees(np.arctan2(x, a))
            phi = np.degrees(np.arctan2(z*s + y*c, np.hypot(x, a)))
            surface = terrain.radius_km(lam, phi, level).astype(float)
            if height_scale != 1:
                surface = radius + (surface - radius) * height_scale
            rho = np.sqrt(surface**2 - r2)
        depth[rows] = rho - radius
        rgb = terrain.albedo_rgb(lam, phi, alb_level)
        if rgb is not None:
            albedo[rows] = rgb.mean(axis=-1)
    if not np.isfinite(depth).all():
        raise MoonlibError("当前地形未覆盖立体图范围。")
    return depth, np.nan_to_num(albedo, nan=0.5)


def _arc_limits(radius, half_width, height, elevation, relief):
    """Bound the visible arc on the near side of the lunar shell.

    Include relief at both edges, all the way to the limb for low viewpoints.
    Gradually widen the spacing outside the central field so that the extra
    relief allowance does not consume all samples on very small selections.
    """
    cos = math.cos(elevation)
    near = elevation - math.acos(max(-1, (cos * (radius - relief) - height / 2) / (radius + relief)))
    rho = math.sqrt((radius - relief)**2 - half_width**2)
    upper = (cos * (radius + relief) + height / 2) / rho
    far = elevation - math.acos(upper) if upper < 1 else elevation + 0.12
    return np.array([far, near]) * radius


def _view_arc(bounds, height, elevation, rows):
    sin = math.sin(elevation)
    scale = height / sin
    a, b = np.arcsinh(bounds / scale)
    count = min(max(2048, rows + 128), max(rows + 2, math.ceil((a-b) * rows / sin)))
    return scale * np.sinh(np.linspace(a, b, count))


def _incline(depth, light, arc, radius, elevation, height, step, check):
    """Project each meridian from foreground to background.

    The first segment crossing a screen row hides all farther intersections.
    Interpolate radiance and camera depth on that same segment. Pixels above
    the actual terrain silhouette remain black.
    """
    mid = depth.shape[1] // 2
    axis = depth[:, (depth.shape[1]-1)//2:mid+1].mean(axis=1)
    center = np.interp(0, arc[::-1], axis[::-1])
    sin, cos = math.sin(elevation), math.cos(elevation)
    v = (np.arange(height) + 0.5 - height / 2) * step
    theta = elevation - arc[::-1] / radius
    vertical, towards = np.cos(theta), np.sin(theta)
    frame = np.zeros((height, depth.shape[1]), np.float32)
    distance = np.full_like(frame, np.nan)
    for col in range(depth.shape[1]):
        if col % 64 == 0:
            check()
        rho = radius + depth[::-1, col].astype(float)
        screen = rho * vertical - (radius + center) * cos
        j = np.searchsorted(np.maximum.accumulate(screen), v)
        hit = (j > 0) & (j < len(screen))
        j = j[hit]
        f = (v[hit] - screen[j-1]) / (screen[j] - screen[j-1])
        shade = light[::-1, col]
        d = rho * towards - (radius + center) * sin
        frame[::-1, col][hit] = shade[j-1] + f * (shade[j] - shade[j-1])
        distance[::-1, col][hit] = d[j-1] + f * (d[j] - d[j-1])
    return distance, frame


def _gradients(depth, step, arc, radius):
    if arc is None:
        return np.gradient(depth, step)
    # Positive array rows run towards the viewer (decreasing arc length).
    dy, dx = np.gradient(depth, -arc, step)
    dy *= radius / (radius + depth)
    return dy, dx


def _lighting(depth, albedo, step, pad, arc, radius):
    """One light and exposure for both eyes, tuned on the visible crop."""
    dy, dx = _gradients(depth, step, arc, radius)
    # Grazing light along the rows brings out low relief. Raise the light
    # over rougher terrain to keep the crater floor out of deep shadow.
    slope = np.percentile(np.abs(dx[:, pad:-pad]), 90)
    altitude = float(np.clip(16 + 28 * slope, 16, 30))
    angle = math.radians(altitude)
    rise = depth + np.arange(depth.shape[1], dtype=np.float32) * (step * math.tan(angle))
    shadow = np.maximum.accumulate(rise, axis=1) - rise
    mu = np.maximum(0, math.sin(angle) + math.cos(angle)*dx) / np.sqrt(1 + dx*dx + dy*dy)
    linear = np.maximum(albedo, 0) * (0.019 + 0.87 * mu * np.exp(-8 * shadow))
    return _expose(linear, pad), altitude


def _sunlight(terrain, depth, albedo, step, pad, lon, lat, rotation, sun, check, arc, height_scale):
    """Project the Moon-fixed Sun onto the same axes as the rectified DEM."""
    up, east = _tangent_basis(lon, lat)
    right, north = _rolled_basis(east, np.cross(up, east), rotation)
    sx, sy, sz = sun @ right, sun @ north, sun @ up
    # Array rows run south. The local surface normal is (-dx, dy, 1).
    radius = terrain.reference_radius_km
    dy, dx = _gradients(depth, step, arc, radius)
    if arc is None:
        radial, tangent = sz, sy
    else:
        st, ct = np.sin(arc[:, None] / radius), np.cos(arc[:, None] / radius)
        radial, tangent = sy * st + sz * ct, sy * ct - sz * st
    mu = np.maximum(0, radial - sx * dx + tangent * dy) / np.sqrt(1 + dx*dx + dy*dy)
    del dx, dy
    h, w = depth.shape
    x = (np.arange(w) + 0.5 - w / 2) * step
    y = (h / 2 - np.arange(h) - 0.5) * step
    for start in range(0, h, 64):
        check()
        rows = slice(start, start + 64)
        z = radius + depth[rows].astype(float)
        north_km = y[rows, None]
        if arc is not None:
            north_km, z = z * st[rows], z * ct[rows]
        elevation = (x * sx + north_km * sy + z * sz) / radius
        # Even the highest terrain cannot see the Sun deep in lunar night.
        mu[rows][elevation < -0.18] = 0
        if not np.any(mu[rows]):
            continue
        points = (x[:, None] * right + north_km[..., None] * north + z[..., None] * up)
        blocked = _occlusion(
            points.reshape(-1, 3), sun, terrain, steps=32, max_range_km=220,
            pixel_km=step, sin_elevation=elevation.ravel(),
            active=mu[rows].ravel() > 0, cancel=check, height_scale=height_scale,
        )
        mu[rows][blocked.reshape(z.shape)] = 0
    # Keep a small, fixed fill so a wholly dark patch remains identifiable.
    linear = np.maximum(albedo, 0) * (0.0035 + 0.87 * mu)
    return _expose(linear, pad), math.degrees(math.asin(float(np.clip(sz, -1, 1))))


def _expose(linear, pad):
    mid, bright = np.percentile(linear[:, pad:-pad], [50, 99.8])
    gain = min(0.19 / max(mid, 1e-6), 0.90 / max(bright, 1e-6), 5.0)
    return np.sqrt(np.clip(linear * gain, 0, 1))


def _eye(light, shift, pad):
    """First intersection along each scanline, looking from the left.

    At a fold the first segment crossing a pixel is visible. Search its
    running maximum but interpolate on the original segment, never across
    a hidden slope. The other eye uses the same operation on reversed rows.
    """
    columns = np.arange(light.shape[1], dtype=float)
    target = columns[pad:-pad]
    frame = np.empty((len(light), len(target)), np.float32)
    for row, delta, out in zip(light, shift, frame):
        xp = columns + delta
        if np.all(np.diff(xp) > 0):
            out[:] = np.interp(target, xp, row, left=0, right=0)
        else:
            i = np.searchsorted(np.maximum.accumulate(xp), target)
            # Large manual angles can move the entire sampled strip out of view.
            hit = (i > 0) & (i < len(row))
            i = i[hit]
            t = (target[hit] - xp[i-1]) / (xp[i] - xp[i-1])
            out.fill(0)
            out[hit] = row[i-1] + t * (row[i] - row[i-1])
            out[target == xp[0]] = row[0]
    return frame


def render_stereo(terrain, *, lon, lat, width_km, height_km, rotation_deg=0,
                  view_rotation_deg=0, view_elevation_deg=90,
                  stereo_angle_deg=None, height_scale=1.0,
                  sun_direction=None, km_per_px=None, check=lambda: None):
    """Render with automatic side lighting or a shared MOON_ME solar direction."""
    if (not all(map(math.isfinite, (lon, lat, width_km, height_km, rotation_deg)))
            or abs(lat) > 90 or abs(lon) > 360 or min(width_km, height_km) < 0.001
            or max(width_km, height_km) > 20 * min(width_km, height_km)):
        raise MoonlibError("立体图选区无效。")
    check()
    if not 0 <= view_rotation_deg <= 360 or not 15 <= view_elevation_deg <= 90:
        raise MoonlibError("旋转角度范围为 0–360°，视角高度范围为 15–90°。")
    if stereo_angle_deg is not None and not 0 <= stereo_angle_deg <= 22:
        raise MoonlibError("视角差范围为 0–22°。")
    if not 0.5 <= height_scale <= 5:
        raise MoonlibError("高程夸张范围为 0.5–5 倍。")
    rotation_deg += view_rotation_deg % 360
    elevation = math.radians(view_elevation_deg)
    # Allow for the lateral overscan and keep even extreme corners on the sphere.
    radius = terrain.reference_radius_km
    diagonal = math.hypot(width_km, height_km)
    scale = min(1.0, 1.65 * radius / diagonal)
    width_km *= scale
    height_km *= scale
    # Overscan both eyes for the depth span of the inclined field. Keep
    # the same sampling window as before for automatic stereograms.
    relief = 12 * height_scale
    manual = None if stereo_angle_deg is None else math.tan(math.radians(stereo_angle_deg / 2))
    margin = 0.047 * width_km
    if manual is not None:
        extent = 0.5 * height_km / math.tan(elevation) + relief
        limit = math.sqrt((0.98 * (radius - relief))**2 - (height_km / 2)**2)
        margin = max(margin, min(manual * extent, width_km * 0.5, limit - width_km / 2))
    half_width = max(0.56 * width_km, 0.5 * width_km + margin)
    cap = math.asin(max(0.56 * diagonal * scale, math.hypot(half_width, height_km / 2))
                    / (radius - relief))
    bounds = None
    if view_elevation_deg < 90:
        bounds = _arc_limits(radius, half_width, height_km, elevation, relief)
        cap = math.acos(math.cos(max(abs(bounds[0]), abs(bounds[-1])) / radius)
                        * math.cos(math.asin(half_width / (radius - relief))))
    lat_rad = math.radians(lat)
    if abs(lat_rad) + cap < math.pi / 2:
        span = math.degrees(math.asin(math.sin(cap) / math.cos(lat_rad)))
        terrain = _tile_window(terrain, lon - span, lon + span,
                               lat - math.degrees(cap), lat + math.degrees(cap))
    longest = max(width_km, height_km)
    native = terrain.dem.km_per_pixel(0)
    if km_per_px is None:
        pixels = round(np.clip(longest / native, 384, 1024))
    else:
        if not math.isfinite(km_per_px) or km_per_px <= 0:
            raise MoonlibError("物理分辨率须为正数。")
        # Keep both axes large enough for the gradient and both eyes within
        # the browser's original stereo canvas budget, even for panoramas.
        minimum = math.ceil(2 * longest / min(width_km, height_km))
        pixels = round(np.clip(longest / max(native, km_per_px), minimum, 4096))
    step = longest / pixels
    width, height = round(width_km / step), round(height_km / step)
    pad = math.ceil(width * (margin / width_km))
    arc = None if bounds is None else _view_arc(bounds, height_km, elevation, height)
    depth, albedo = _surface(terrain, lon, lat_rad, math.radians(rotation_deg),
                             width, height, step, pad, check, arc, height_scale)
    check()
    if sun_direction is not None:
        light, altitude = _sunlight(terrain, depth, albedo, step, pad, lon, lat,
                                    rotation_deg, np.asarray(sun_direction, dtype=float), check, arc, height_scale)
    else:
        if arc is None:
            depth -= np.median(depth[:, pad:-pad])
        light, altitude = _lighting(depth, albedo, step, pad, arc, radius)
    del albedo
    if arc is not None:
        depth, light = _incline(depth, light, arc, radius, elevation, height, step, check)
    crop = depth[:, pad:-pad]
    if arc is not None:
        # The sky has no surface and must not affect convergence or parallax.
        visible = np.isfinite(crop)
        if not visible.any():
            raise MoonlibError("视野内没有可见月面，请提高视角高度。")
        depth -= np.median(crop[visible])
        crop = crop[visible]
        np.nan_to_num(depth, copy=False)
    elif sun_direction is not None:
        depth -= np.median(crop)
    # Target about 0.9 CSS px at the trial's 200 px panel width. Limit the
    # stereo angle to the 22 degree trial and also bound isolated extremes.
    p95 = float(np.percentile(np.abs(crop), 95))
    tangent = manual
    if tangent is None:
        tangent = min(math.tan(math.radians(11)), 0.0045 * width_km / (2 * max(p95, 1e-8)),
                      0.015 * width_km / (2 * max(float(np.abs(depth).max()), 1e-8)))
    shift = depth * (tangent / step)
    check()
    left = _eye(light, shift, pad)
    right = _eye(light[:, ::-1], shift[:, ::-1], pad)[:, ::-1]
    return left, right, {
        "width": width, "height": height, "width_km": width * step, "height_km": height * step,
        "view_rotation_deg": view_rotation_deg, "view_elevation_deg": view_elevation_deg,
        "height_scale": height_scale, "angle_auto": manual is None,
        "km_per_px": step, "light_deg": altitude, "angle_deg": math.degrees(2 * math.atan(tangent)),
        "disparity_px": 2 * p95 * tangent / step, "source": _terrain_source_name(terrain),
    }
