from pydantic import BaseModel, ConfigDict, Field


class ChunkPoint(BaseModel):
    """A 16 × 16 × 16 section address, rather than a block position."""

    model_config = ConfigDict(extra="forbid")
    x: int = Field(strict=True, ge=-1875000, le=1875000)
    y: int = Field(strict=True, ge=-4, le=20)
    z: int = Field(strict=True, ge=-1875000, le=1875000)

    def key(self):
        return self.x, self.y, self.z


class ChunkRead(ChunkPoint):
    revision: str | None = Field(default=None, max_length=64)


class ChunkReads(BaseModel):
    chunks: list[ChunkRead] = Field(min_length=1, max_length=8)


class ChunkWatch(BaseModel):
    generation: int = Field(strict=True, ge=0, le=2147483647)
    chunks: list[ChunkPoint] = Field(max_length=125)
