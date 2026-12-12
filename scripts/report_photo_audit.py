"""Local/offline bridge for the optional freyra.photo.v1 experiment.

Call only for bytes already authorised for an immutable submission. The returned
record belongs in an internal audit trail, never in the published report.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from freyra_photo import analyse, matches

MODEL = "demo-1"
WEIGHTS = "fe63c2e6322c03ccffc8601adbfd147aef6e247537891a74062b1469fc0db81e"
VALIDATION = "0eb312023cfb4c3b458badafdc43c30a18accae1ae7ebdf6036bea6f2ba991c8"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inspect_photo(original: bytes, *, job: str, revision: int, checksum: str,
                  directory: Path | None = None):
    if digest(original) != checksum:
        raise ValueError("Originalen matcher ikke den godkendte kilde.")
    record = dict(model_version=MODEL, weights_sha256=WEIGHTS,
                  validation_sha256=VALIDATION, deployment_approved=False,
                  human_assessment=None, state="disabled", analysis=None)
    if directory is None:
        return record
    try:
        weights = (directory / (MODEL + ".json")).read_bytes()
        validation = (directory / "validation.json").read_bytes()
        if digest(weights) != WEIGHTS or digest(validation) != VALIDATION:
            return dict(record, state="unknown_artifact")
        record["validation"] = json.loads(validation)
        # Analyse exactly the bytes whose digest was approved for this experiment.
        with TemporaryDirectory() as folder:
            pinned = Path(folder) / "weights.json"
            pinned.write_bytes(weights)
            result = analyse(original, job, revision, model=pinned)
        if not matches(result, job, revision, checksum):
            return dict(record, state="unmatched")
        state = "unavailable" if result["suggestion"] == "unavailable" else "needs_human_review"
        return dict(record, state=state, analysis=result)
    except (OSError, ValueError, RuntimeError, TypeError, KeyError):
        return dict(record, state="unavailable")
