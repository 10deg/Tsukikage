"""Umbrelume v0.3 radial spectral illumination, using its offline web assets.

The ray transport and colorimetry follow LoveDaisy's MIT-licensed Umbrelume
web/kernel.js. See data/umbrelume for the license, source terms, and hashes.
"""

import gzip
import hashlib
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING, Dict

import numpy as np

if TYPE_CHECKING:
    from .eclipse import LunarEclipse


_DATA = Path(__file__).with_name("data") / "umbrelume"


@lru_cache(maxsize=1)
def _manifest() -> dict:
    return json.loads((_DATA / "manifest.json").read_text(encoding="utf-8"))


def _unpack(descriptor: dict) -> Dict[str, np.ndarray]:
    packed = (_DATA / descriptor["file"]).read_bytes()
    if hashlib.sha256(packed).hexdigest() != descriptor["sha256"]:
        raise ValueError(f"Umbrelume data failed its checksum: {descriptor['file']}")
    raw = gzip.decompress(packed)
    return {
        name: np.ndarray(field["shape"], dtype=field["dtype"], buffer=raw, offset=field["offset"])
        for name, field in descriptor["fields"].items()
    }


@lru_cache(maxsize=1)
def _common() -> Dict[str, np.ndarray]:
    return _unpack(_manifest()["common"])


@lru_cache(maxsize=4)
def _family(name: str):
    common = _common()
    manifest = _manifest()
    descriptor = manifest["families"][name]
    grid = manifest["geometries"][descriptor["geometry"]]
    atmosphere = _unpack(descriptor)
    columns = np.column_stack((common[grid["components"]], atmosphere["components"]))
    factors = np.vstack((common["factors"], atmosphere["factors"]))
    receivers = np.repeat(np.arange(common["radius"].size), np.diff(common[grid["offsets"]]))
    weights = common["weight"][np.cumsum(common[grid["weightDelta"]])]
    return columns, factors, receivers, common[grid["index"]], weights


@dataclass(frozen=True)
class SpectralProfile:
    radius_km: np.ndarray
    outer: np.ndarray
    airlight_rgb: np.ndarray
    umbra_km: float
    penumbra_km: float

    def surface_light(self, eclipse: "LunarEclipse", points: np.ndarray) -> Dict[str, np.ndarray]:
        """Sample each surface ray in the anti-solar plane from Moon's ephemeris."""
        earth = np.asarray(eclipse.earth_position_km)
        sun_to_earth = earth - np.asarray(eclipse.sun_position_km)
        sun_distance = np.linalg.norm(sun_to_earth)
        axis = sun_to_earth / sun_distance
        from_earth = points - earth
        axial = np.einsum("ij,j->i", from_earth, axis)
        radius = np.linalg.norm(from_earth - axial[:, None] * axis, axis=1)

        # Align the two geometric contacts at the actual Earth/Moon and Sun/Earth
        # distances. The atmospheric paths are those of the reference profile.
        earth_radius = eclipse.earth_radius_km * (1.0 + axial / sun_distance)
        sun_radius = eclipse.sun_radius_km * axial / sun_distance
        umbra = earth_radius - sun_radius
        penumbra = earth_radius + sun_radius
        sample = np.where(
            radius < umbra, radius * self.umbra_km / umbra,
            self.umbra_km + (radius - umbra) * (self.penumbra_km - self.umbra_km) / (penumbra - umbra),
        )
        sample = np.where(radius > penumbra, self.penumbra_km + radius - penumbra, sample)

        return {
            "sun_visible": np.interp(sample, self.radius_km, self.outer, right=1.0),
            "refracted": np.column_stack([
                np.interp(sample, self.radius_km, channel, right=0.0)
                for channel in self.airlight_rgb.T
            ]),
            "earth_direction": -from_earth / np.linalg.norm(from_earth, axis=1)[:, None],
        }


@lru_cache(maxsize=32)
def spectral_profile(aerosol: str, ozone_du: float, aod550: float, rh: float) -> SpectralProfile:
    """Reconstruct the radial field once per atmosphere for all tiles and frames."""
    manifest = _manifest()
    common = _common()
    scalable = aerosol in ("opac", "opac-ft")
    preset = manifest["presets"]["none" if scalable and aod550 == 0 else aerosol]
    columns, factors, receivers, ray_index, weights = _family(preset["family"])
    amplitudes = preset["amplitudes"].copy()
    amplitudes[1] = ozone_du
    if scalable and aod550 > 0:
        humidities, growth = np.asarray(manifest["rh_knots"]).T
        amplitudes[2] = aod550 * np.interp(rh, humidities, growth)

    # The conversion to linear RGB and the annular receiver sum are both
    # linear. Convert each ray first to avoid a per-receiver spectral loop.
    rgb_weights = (common["cie"] @ common["rgbMatrix"].T) * common["reference"][:, None]
    tau = np.einsum("ij,jk->ik", columns * amplitudes, factors)
    node_rgb = np.einsum("ij,jk->ik", np.exp(-tau), rgb_weights)
    outer = common["outer"]
    airlight = np.column_stack([
        np.bincount(receivers, weights=channel[ray_index] * weights, minlength=outer.size)
        for channel in node_rgb.T
    ])
    airlight.setflags(write=False)
    radius = common["radius"] / 1000.0
    radius.setflags(write=False)
    umbra, penumbra = np.asarray(manifest["boundaries_m"]) / 1000.0
    return SpectralProfile(radius, outer, airlight, umbra, penumbra)
