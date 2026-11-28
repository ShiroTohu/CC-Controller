"""Bounded, server-side Mojang lookups. Never fetch a user-supplied URL."""

import asyncio
import base64
import binascii
from io import BytesIO
import json
import re
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException
from PIL import Image, UnidentifiedImageError

from app.schemas.minecraft_profile import normalized_identity

JSON_LIMIT = 64 * 1024
PNG_LIMIT = 256 * 1024


async def bounded_get(client, url, limit, *, missing_profile=False):
    async with client.stream("GET", url) as response:
        if missing_profile and response.status_code in (204, 404):
            raise HTTPException(404, "Minecraft profile not found")
        if response.status_code == 429:
            raise HTTPException(
                503, "Mojang is rate limiting requests; try again later"
            )
        if response.status_code != 200:
            raise HTTPException(502, "Could not update the skin from Mojang")
        data = bytearray()
        async for chunk in response.aiter_bytes(chunk_size=16384):
            data.extend(chunk)
            if len(data) > limit:
                raise ValueError("Oversized Mojang response")
        return bytes(data)


def normalize_png(data):
    with Image.open(BytesIO(data)) as image:
        if (
            image.format != "PNG"
            or image.size not in ((64, 64), (64, 32))
            or getattr(image, "n_frames", 1) != 1
        ):
            raise ValueError("Unsupported Minecraft skin image")
        image.verify()
    with Image.open(BytesIO(data)) as image:
        # Legacy skins have the same face/hat coordinates. Normalize to a square
        # atlas so the browser always uses identical pixel-exact crop positions.
        result = Image.new("RGBA", (64, 64))
        result.paste(image.convert("RGBA"), (0, 0))
        output = BytesIO()
        result.save(output, format="PNG")
        return output.getvalue()


def texture_url(value):
    parsed = urlsplit(value)
    if (
        parsed.scheme not in ("https", "http")
        or parsed.netloc != "textures.minecraft.net"
        or parsed.query
        or parsed.fragment
        or not re.fullmatch(r"/texture/[0-9a-f]{32,64}", parsed.path)
    ):
        raise ValueError("Untrusted texture URL")
    return "https://textures.minecraft.net" + parsed.path


async def fetch_minecraft_skin(identity):
    """Return a resolved UUID, current name, and sanitized PNG (or default skin)."""
    identity = normalized_identity(identity)
    try:
        async with (
            asyncio.timeout(20),
            httpx.AsyncClient(
                timeout=httpx.Timeout(8, connect=3),
                follow_redirects=False,
                trust_env=False,
                headers={"User-Agent": "CC-Controller/Minecraft-Skin"},
            ) as client,
        ):
            if not re.fullmatch(r"[0-9a-f]{32}", identity):
                lookup = json.loads(
                    await bounded_get(
                        client,
                        "https://api.minecraftservices.com/minecraft/profile/lookup/name/"
                        + identity,
                        JSON_LIMIT,
                        missing_profile=True,
                    )
                )
                identity = normalized_identity(lookup["id"])
                if not re.fullmatch(r"[0-9a-f]{32}", identity):
                    raise ValueError("Invalid Mojang UUID")
            profile = json.loads(
                await bounded_get(
                    client,
                    "https://sessionserver.mojang.com/session/minecraft/profile/"
                    + identity,
                    JSON_LIMIT,
                    missing_profile=True,
                )
            )
            if normalized_identity(profile["id"]) != identity or not re.fullmatch(
                r"[A-Za-z0-9_]{1,16}", profile["name"]
            ):
                raise ValueError("Invalid Mojang profile")
            properties = profile["properties"]
            encoded = next(
                (
                    item["value"]
                    for item in properties
                    if item.get("name") == "textures"
                ),
                None,
            )
            if encoded is None:
                raise ValueError("Missing texture property")
            png = None
            if encoded is not None:
                textures = json.loads(base64.b64decode(encoded, validate=True))
                if (
                    "profileId" in textures
                    and normalized_identity(textures["profileId"]) != identity
                ):
                    raise ValueError("Texture profile mismatch")
                skin = textures["textures"].get("SKIN")
                if skin is not None:
                    png = normalize_png(
                        await bounded_get(client, texture_url(skin["url"]), PNG_LIMIT)
                    )
            return identity, profile["name"], png
    except HTTPException:
        raise
    except (httpx.HTTPError, TimeoutError):
        raise HTTPException(
            502, "Mojang could not be reached; your saved skin has not changed"
        )
    except (
        ValueError,
        SyntaxError,
        RecursionError,
        KeyError,
        TypeError,
        AttributeError,
        binascii.Error,
        UnidentifiedImageError,
        OSError,
        Image.DecompressionBombError,
    ):
        raise HTTPException(
            502, "Mojang returned an invalid skin; your saved skin has not changed"
        )
