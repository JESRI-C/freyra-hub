"""End-to-end evidence for the synthetic case only. No user or storage access."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from freyra_photo import matches
from report_photo_audit import inspect_photo, digest

out = Path(os.environ["M3_OUTPUT"])
read = lambda file: json.loads(file.read_text(encoding="utf-8"))
n2 = read(Path(os.environ["M3_N2"]))
assert n2["synthetic"] is True
proof = read(out/"db-checks.json")
report = read(out/"db-report.json")
pin = report["content"]["workOrderApproval"]
assert proof["approval"]["revisionId"] == report["id"]
assert proof["approval"]["reviewId"] == pin["reviewId"]
assert proof["approval"]["submissionId"] == pin["submissionId"]
assert n2["P01"]["task"] == pin["actionId"]
job, revision = n2["P01"]["job_id"], pin["submissionVersion"]
models = Path(os.environ["M3_MODEL"])
rows = []
package_hash = digest((out/"proevepark.zip").read_bytes())
with ZipFile(out/"proevepark.zip") as archive, TemporaryDirectory() as folder:
    assert json.loads(archive.read("rapportversion.json")) == report
    assert archive.read("rapport.pdf") == (out/"proevepark.pdf").read_bytes()
    for name in archive.namelist():
        if name.endswith((".txt",".json")):
            assert not any(key in archive.read(name) for key in
                           (b"model_version",b"photo_sha256",b"suggestion",b"freyra.photo"))
    for link in proof["joins"]:
        source, = [s for s in report["content"]["sources"] if s["id"] == link["report_source_id"]]
        data = archive.read("originaler/"+link["evidence_version_id"]+".png")
        sha = source["checksum"]
        assert sha == link["sha256"] == digest(data)
        def run(directory):
            return inspect_photo(data,job=job,revision=revision,checksum=sha,directory=directory)
        trial = run(models)
        assert trial["state"] == "needs_human_review"
        result = trial["analysis"]
        assert matches(result, job, revision, sha)
        assert not matches(result, job, revision-1, sha)
        assert not matches(result, "B", revision, sha)
        assert not matches(result, job, revision, next(j["sha256"] for j in proof["joins"] if j["sha256"]!=sha))
        assert not matches(dict(result,model_version="demo-0"),job,revision,sha)
        assert not matches(dict(result,approved=True),job,revision,sha)
        assert not matches(dict(result,score=None),job,revision,sha)
        assert run(None)["state"]=="disabled"
        assert run(Path(folder)/"missing")["state"]=="unavailable"
        temp = Path(folder)
        (temp/"validation.json").write_bytes((models/"validation.json").read_bytes())
        (temp/"demo-1.json").write_bytes((models/"demo-1.json").read_bytes()+b" ")
        assert run(temp)["state"]=="unknown_artifact"
        assert run(models)==trial
        try:
            inspect_photo(data+b"x",job=job,revision=revision,checksum=sha,directory=models)
        except ValueError:
            pass
        else:
            raise AssertionError("altered original accepted")
        rows.append(dict(link=link,trial=trial))
assert digest((out/"proevepark.zip").read_bytes()) == package_hash
assert len(rows)==2
audit=dict(synthetic=True,report_id=report["report_id"],report_revision_id=report["id"],
           execution_review=proof["approval"],scope="execution_and_documentation",
           observation_approved=False, model_approved=False,package_sha256=package_hash,
           checks=["other job","older submission","crossed photo","old model","added approval",
                   "partial result","off","missing","changed weights","rollback","changed original"],
           photos=rows)
(out/"private-model-audit.json").write_text(json.dumps(audit,indent=2),encoding="utf-8")
print([(row["link"]["fixture_upload_alias"],row["trial"]["state"]) for row in rows])
