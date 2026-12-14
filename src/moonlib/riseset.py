"""Moonrise, upper transit and moonset for the nearest lunar passage.

The default follows Stellarium's definition: the Moon's refracted upper limb
touches the horizon at rise/set, and its centre crosses the local meridian at
transit. Station-centred elevations already include parallax.
"""

from __future__ import annotations

import enum
import math
from dataclasses import dataclass
from typing import Callable, Literal, Tuple

import numpy as np

from .errors import MoonlibError
from .frames import az_el
from .kernels import kernel_session
from .models import RiseSetEvents, TransitDetails
from .numerics import bisect_root, golden_minimum
from .observer import Observer
from .timeutil import SECONDS_PER_HOUR, to_et, to_utc, utc_now

__all__ = [
    "RiseSetMode",
    "RiseSetOptions",
    "RISE_SET_THRESHOLD_DEG",
    "rise_set_transit",
    "transit_details",
]

#: Historical fixed thresholds, retained for callers that imported them.
#: Observational rise/set now uses the time-dependent upper limb.
RISE_SET_THRESHOLD_DEG = {
    "observational": 0.125,
    "geometric": 0.0,
}

# Stellarium's inverse refraction evaluated at apparent altitude 0°, with
# the refraction model's standard pressure (1013 hPa) and temperature (10 °C).
_HORIZON_REFRACTION_DEG = 34.341 / 60.0 * (1013.0 / 1010.0)
_FIXED_ANGULAR_RADIUS_DEG = 34.0 / 120.0
_PASSAGE_HALF_WIDTH_S = 13.0 * SECONDS_PER_HOUR


class RiseSetMode(str, enum.Enum):
    """Presets used when no explicit rise/set options are provided."""

    OBSERVATIONAL = "observational"
    GEOMETRIC = "geometric"

    @property
    def threshold_deg(self) -> float:
        """Historical fixed threshold; observational calculations are dynamic."""
        return RISE_SET_THRESHOLD_DEG[self.value]


@dataclass(frozen=True)
class RiseSetOptions:
    """Select the lunar limb, diameter, horizon refraction and transit definition.

    ``fixed_34_arcmin`` is a full lunar diameter. The diameter is used only
    for ``upper_limb``. ``refraction`` applies a standard horizon correction to
    rise/set; the reported elevations remain geometric.
    """

    limb: Literal["upper_limb", "center"] = "upper_limb"
    diameter: Literal["apparent", "fixed_34_arcmin"] = "apparent"
    refraction: bool = True
    transit: Literal["meridian", "highest"] = "meridian"

    def __post_init__(self) -> None:
        if self.limb not in ("upper_limb", "center"):
            raise MoonlibError(f"Unknown rise/set limb: {self.limb!r}.")
        if self.diameter not in ("apparent", "fixed_34_arcmin"):
            raise MoonlibError(f"Unknown rise/set diameter: {self.diameter!r}.")
        if not isinstance(self.refraction, bool):
            raise MoonlibError("Rise/set refraction must be a boolean.")
        if self.transit not in ("meridian", "highest"):
            raise MoonlibError(f"Unknown transit definition: {self.transit!r}.")


def _angular_radius_deg(radius_km: float, distance_km: float) -> float:
    return math.degrees(math.asin(radius_km / distance_km))


def _meridian_east(et: float, observer: Observer) -> float:
    horizontal = az_el("MOON", et, observer)
    # East component of the unit direction, continuous through zenith and the
    # azimuth wrap. It changes from positive to negative at upper transit.
    return math.cos(math.radians(horizontal.elevation_deg)) * math.sin(
        math.radians(horizontal.azimuth_deg)
    )


def _crossings(
    function: Callable[[float], float], grid: np.ndarray, samples: np.ndarray,
    *, rising: bool,
) -> list[float]:
    above = samples >= 0.0
    brackets = np.flatnonzero((~above[:-1] & above[1:]) if rising
                              else (above[:-1] & ~above[1:]))
    return [bisect_root(function, float(grid[i]), float(grid[i + 1]), tol=1e-3)
            for i in brackets]


def _transit(
    observer: Observer, reference: float, step: float, definition: str,
) -> Tuple[float, float]:
    start = reference - _PASSAGE_HALF_WIDTH_S
    end = reference + _PASSAGE_HALF_WIDTH_S
    grid = np.arange(start, end + step, step)
    if definition == "meridian":
        def east(t: float) -> float:
            return _meridian_east(t, observer)

        samples = np.array([east(float(t)) for t in grid])
        crossings = _crossings(east, grid, samples, rising=False)
        instant = min(crossings, key=lambda t: abs(t - reference))
        return instant, az_el("MOON", instant, observer).elevation_deg

    def negative_elevation(t: float) -> float:
        return -az_el("MOON", t, observer).elevation_deg

    samples = np.array([negative_elevation(float(t)) for t in grid])
    candidates = np.flatnonzero(
        (samples[1:-1] <= samples[:-2]) & (samples[1:-1] <= samples[2:])
    ) + 1
    if not candidates.size:
        candidates = [int(np.argmin(samples))]
    best = min(
        (golden_minimum(negative_elevation, float(grid[max(0, i - 1)]),
                        float(grid[min(grid.size - 1, i + 1)]), tol=1e-3)
         for i in candidates),
        key=lambda result: abs(result[0] - reference),
    )
    return best[0], -best[1]


# ---------------------------------------------------------------------------
# public API
# ---------------------------------------------------------------------------
def rise_set_transit(
    observer: Observer,
    when=None,
    mode: "RiseSetMode | str" = RiseSetMode.OBSERVATIONAL,
    *,
    options: RiseSetOptions | None = None,
    transit_step_s: float = 600.0,
    event_step_s: float = 240.0,
    search_hours: float = 30.0,
) -> RiseSetEvents:
    """Moonrise, transit and moonset for the cycle containing *when*.

    Parameters
    ----------
    observer
        Observing site.
    when
        Reference instant; anything accepted by :func:`moonlib.timeutil.to_et`.
        Defaults to now.
    mode
        ``'observational'`` (default) or ``'geometric'``.
    options
        Explicit conventions. The geometric preset otherwise uses the lunar
        centre with refraction off; both presets use meridian transit.
    transit_step_s
        Coarse step used to locate the transit (seconds).
    event_step_s
        Coarse step used to locate rise/set crossings (seconds).  Four minutes
        is fine for mid-latitudes; shorten it if you observe above ~65°
        latitude where horizon grazes can be brief.
    search_hours
        Half-width of the rise/set search window around the transit.

    Returns
    -------
    RiseSetEvents
        ``rise_utc`` / ``set_utc`` may be ``None`` when no crossing occurs
        within the window (polar day/night or a circumpolar Moon).
        ``next_rise_utc`` is the first future rise after the cycle's rise.
    """
    observer = Observer.from_value(observer)
    try:
        resolved_mode = RiseSetMode(mode)
    except ValueError as exc:
        raise MoonlibError(
            f"Unknown rise/set mode {mode!r}; use 'observational' or 'geometric'."
        ) from exc
    if options is None:
        options = (RiseSetOptions(limb="center", refraction=False)
                   if resolved_mode is RiseSetMode.GEOMETRIC else RiseSetOptions())
    for name, value in (("transit_step_s", transit_step_s),
                        ("event_step_s", event_step_s), ("search_hours", search_hours)):
        if not math.isfinite(value) or value <= 0:
            raise MoonlibError(f"{name} must be finite and positive.")

    et_ref = to_et(utc_now() if when is None else when)
    transit_et, transit_elevation = _transit(
        observer, et_ref, min(transit_step_s, SECONDS_PER_HOUR), options.transit
    )
    refraction = _HORIZON_REFRACTION_DEG if options.refraction else 0.0
    radius_km = kernel_session().constants.moon_radius_km

    def horizon(t: float) -> float:
        horizontal = az_el("MOON", t, observer)
        elevation = horizontal.elevation_deg + refraction
        if options.limb == "upper_limb":
            elevation += (_angular_radius_deg(radius_km, horizontal.range_km)
                          if options.diameter == "apparent" else _FIXED_ANGULAR_RADIUS_DEG)
        return elevation

    # Include the exact transit to bracket short grazes around it. The longer
    # window also provides future events when this passage is circumpolar.
    span = search_hours * SECONDS_PER_HOUR
    start, end = transit_et - span, max(et_ref, transit_et) + span
    grid = np.arange(start, end, event_step_s)
    grid = np.unique(np.append(grid, [transit_et, max(et_ref, start), end]))
    samples = np.array([horizon(float(t)) for t in grid])
    rises = _crossings(horizon, grid, samples, rising=True)
    sets = _crossings(horizon, grid, samples, rising=False)
    rise_et = next((t for t in reversed(rises)
                    if 0.0 <= transit_et - t <= _PASSAGE_HALF_WIDTH_S), None)
    set_et = next((t for t in sets
                   if 0.0 <= t - transit_et <= _PASSAGE_HALF_WIDTH_S), None)
    after = max(et_ref, rise_et) if rise_et is not None else et_ref
    next_rise_et = next((t for t in rises if t > after + 0.001), None)
    next_set_et = next((t for t in sets if t >= et_ref), None)

    return RiseSetEvents(
        rise_utc=None if rise_et is None else to_utc(rise_et),
        transit_utc=to_utc(transit_et),
        set_utc=None if set_et is None else to_utc(set_et),
        mode=resolved_mode.value,
        rise_azimuth_deg=(
            None if rise_et is None else az_el("MOON", rise_et, observer).azimuth_deg
        ),
        set_azimuth_deg=(
            None if set_et is None else az_el("MOON", set_et, observer).azimuth_deg
        ),
        transit_elevation_deg=transit_elevation,
        next_rise_utc=None if next_rise_et is None else to_utc(next_rise_et),
        next_set_utc=None if next_set_et is None else to_utc(next_set_et),
    )


def transit_details(observer: Observer, transit_et: float) -> TransitDetails:
    """Elevation, azimuth and apparent size of the Moon at a transit instant."""
    observer = Observer.from_value(observer)
    horizontal = az_el("MOON", transit_et, observer)
    radius_km = kernel_session().constants.moon_radius_km
    diameter_deg = 2.0 * _angular_radius_deg(radius_km, horizontal.range_km)
    return TransitDetails(
        when_utc=to_utc(transit_et),
        et=float(transit_et),
        elevation_deg=horizontal.elevation_deg,
        azimuth_deg=horizontal.azimuth_deg,
        angular_diameter_arcsec=diameter_deg * 3600.0,
    )
