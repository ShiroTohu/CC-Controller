from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints


JobName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class RenameJob(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: JobName
