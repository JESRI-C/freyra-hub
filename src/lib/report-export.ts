import { jsPDF } from "jspdf";
import { REPORT_FONT } from "./fonts/report-font";
import type { ReportImage } from "@/services/report-assets";
import {
  BASIS_LABELS,
  numberedAtlasMapPoints,
  reportPhotoMapNumbers,
  reportWorkOrderDataBasis,
  type ReportRevision,
} from "./report-document";
import { PhotoComparisonSchema, comparisonCaptureLabel } from "./photo-comparison";

export type ReportFormat = "pdf" | "docx" | "csv" | "geojson";
const encoder = new TextEncoder();
function xml(s: string) {
  return s.replace(
    /[<>&"']/g,
    (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!,
  );
}
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
/** Standards-compliant uncompressed ZIP, sufficient for a small editable OOXML document. */
export function zipFiles(files: Record<string, string | Uint8Array>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = encoder.encode(path),
      data = typeof text === "string" ? encoder.encode(text) : text,
      crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x800, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, data.length, true);
    l.setUint32(22, data.length, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);
    const cd = new Uint8Array(46 + name.length),
      c = new DataView(cd.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x800, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true);
    c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    cd.set(name, 46);
    chunks.push(local, data);
    central.push(cd);
    offset += local.length + data.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0),
    end = new Uint8Array(22),
    e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, central.length, true);
  e.setUint16(10, central.length, true);
  e.setUint32(12, size, true);
  e.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + 22);
  let pos = 0;
  for (const chunk of [...chunks, ...central, end]) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}
/** Structural consistency only. The authorised frozen submission remains the source of truth. */
export function checkWorkOrderExport(revision: ReportRevision) {
  const { sections, sources } = revision.content;
  for (const section of sections) {
    if (
      section.basis !== "screening" &&
      /\bartsforslag\s*[:.]|\bspecies_suggestion\b/i.test(section.text)
    )
      throw new Error("Artsforslag må kun vises som screening.");
  }
  const ids = new Set<string>();
  for (const source of sources) {
    if (!source.id.startsWith("task-original:")) continue;
    if (ids.has(source.id) || !source.checksum || !/^[0-9a-f]{64}$/.test(source.checksum))
      throw new Error("Ugyldig eller gentaget originalreference i rapporten.");
    ids.add(source.id);
  }
  for (const section of sections) {
    for (const id of section.sourceIds) {
      if (id.startsWith("task-original:") && !ids.has(id))
        throw new Error("Rapporten henviser til en original, der mangler i kilderegisteret.");
    }
  }
  // The ZIP includes the entire revision, including fields not rendered by the PDF.
  // Never publish the model envelope. Human findings belong in reviewed sections.
  const pending: unknown[] = [revision];
  const visited = new Set<object>();
  while (pending.length) {
    const value = pending.pop();
    if (
      typeof value === "string" &&
      (/freyra\.photo\.v/i.test(value) ||
        (value.includes("photo_sha256") && value.includes("suggestion")))
    )
      throw new Error("Fjern modeldata fra rapportens tekst.");
    if (!value || typeof value !== "object" || visited.has(value)) continue;
    visited.add(value);
    if (
      ("schema" in value &&
        typeof value.schema === "string" &&
        value.schema.startsWith("freyra.photo.")) ||
      ("photo_sha256" in value && "suggestion" in value)
    )
      throw new Error(
        "Fjern modeldata fra rapportgrundlaget. Bevar dem i den separate fotokontrol.",
      );
    for (const child of Object.values(value)) pending.push(child);
  }
}

export function reportLines(revision: ReportRevision): string[] {
  checkWorkOrderExport(revision);
  const c = revision.content;
  const source = reportWorkOrderDataBasis(c);
  const mapNumbers = reportPhotoMapNumbers(c);
  return [
    "FREYRA",
    c.title,
    `Modtager: ${c.organizationName}`,
    `Version ${revision.version} | ${revision.status === "approved" ? "Godkendt" : "KLADDE - ikke godkendt"}`,
    `Rapport: ${revision.report_id}`,
    `Gemte kilder pr. ${revision.created_at}`,
    `Scope: ${c.scope}`,
    `Målgruppe: ${c.audience}`,
    "",
    ...(source && source.kind !== "unknown"
      ? [
          "Udførelsens datagrundlag",
          source.label,
          source.description,
          `Udførelseskilde: ${c.workOrderApproval!.executionRevisionId}`,
          "",
        ]
      : []),
    ...c.sections.flatMap((s) => [
      s.title,
      `Grundlag: ${BASIS_LABELS[s.basis]}`,
      s.text || "Grundlaget er ikke dokumenteret.",
      `Kilder: ${s.sourceIds.join(", ") || "Ingen"}`,
      "",
    ]),
    ...(c.workflowSnapshot
      ? [
          "Dokumentationsreview (ingen automatisk effektgodkendelse)",
          c.workflowSnapshot.review
            ? c.workflowSnapshot.review.decision +
              ": " +
              c.workflowSnapshot.review.reason +
              " · inputversioner: " +
              c.workflowSnapshot.review.inputIds.join(", ")
            : "Afventer versionsafgrænset dokumentationsreview.",
        ]
      : []),
    "Kilderegister",
    ...(c.sources.length ? [] : ["Ingen registrerede kilder."]),
    c.photoAtlas
      ? c.photoAtlas.illustratedPhotoCount === undefined
        ? "Fotobilaget indeholder visningskopier fra den registrerede atlasfil. Originalreferencer og registrerede originalchecksums fremgår ved fotoerne; de erstatter ikke verificerede originalfiler."
        : `Fotoatlasset omfatter ${c.photoAtlas.photoIds.length} registreringer og ${c.photoAtlas.illustratedPhotoCount} indlejrede illustrationer. Filreferencer og kontrolsummer stammer fra kilden.`
      : "Fotoatlas medtager kun JPEG/PNG-kilder med gemt filsti og originalchecksum. Øvrige kilder er kun medtaget som referencer.",
    ...c.sources.flatMap((s) => [
      mapNumbers.has(s.id)
        ? `Kortpunkt ${mapNumbers.get(s.id)} · ${s.title} · ${s.id}`
        : `${s.id}: ${s.title}`,
      `Metode: ${s.method}; version: ${s.version}`,
      `Dato: ${s.localCaptureDate ? comparisonCaptureLabel(s) : (s.capturedAt ?? "Ukendt")}; GPS: ${s.position?.join(", ") ?? "Mangler"}`,
      ...(s.photoPointReview
        ? [`Fotopunkt ${s.photoPointReview.bindingId}. Faglig gennemgang ${s.photoPointReview.id}.`]
        : []),
      `${s.id.startsWith("field:") || s.id.startsWith("survey-area:") ? "Registrering SHA-256" : "Original SHA-256"}: ${s.checksum ?? "Ikke dokumenteret"}`,
    ]),
    ...numberedAtlasMapPoints(c, mapNumbers).map(
      (point) =>
        `Kortpunkt ${point.number} · Atlasfoto ${point.id} · GPS ${point.position.join(", ")}`,
    ),
  ];
}
function reportImageHeading(revision: ReportRevision, image: ReportImage) {
  if (image.id !== "gps-overview") return "Fotoatlas";
  if (revision.content.natureSurvey) return "Naturens undersøgelsesområder";
  return revision.content.bridgeObservations?.length
    ? "Broer og rørunderføringer"
    : "Fotopositioner";
}

export function buildDocx(revision: ReportRevision, images: ReportImage[] = []): Uint8Array {
  const source = reportWorkOrderDataBasis(revision.content);
  const headings = new Set([
    revision.content.title,
    ...revision.content.sections.map((s) => s.title),
    "Kilderegister",
    ...(source && source.kind !== "unknown" ? ["Udførelsens datagrundlag", source.label] : []),
  ]);
  const paragraphs = reportLines(revision)
    .map(
      (line) =>
        `<w:p><w:pPr><w:spacing w:after="80"/>${headings.has(line) ? "<w:keepNext/>" : ""}</w:pPr><w:r><w:rPr>${headings.has(line) ? '<w:b/><w:sz w:val="28"/>' : '<w:sz w:val="20"/>'}</w:rPr><w:t xml:space="preserve">${xml(line).replace(/\r?\n/g, '</w:t><w:br/><w:t xml:space="preserve">')}</w:t></w:r></w:p>`,
    )
    .join("");
  const files: Record<string, string | Uint8Array> = {};
  const indexById = new Map(images.map((image, index) => [image.id, index]));
  images.forEach((image, index) => {
    files[`word/media/image${index}.${image.format}`] = image.bytes;
  });
  const imageBlock = (index: number, drawingId: number, maxWidth: number, maxHeight: number) => {
    const image = images[index];
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
    const width = Math.round(image.width * scale);
    const height = Math.round(image.height * scale);
    return `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${width}" cy="${height}"/><wp:docPr id="${drawingId}" name="${xml(image.id)}" descr="${xml(image.caption)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${drawingId}" name="Image ${drawingId}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="image${index}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:p><w:r><w:t>${xml(image.caption)}</w:t></w:r></w:p>`;
  };
  const imagePageHeading = (heading: string) =>
    `<w:p><w:pPr><w:pageBreakBefore/><w:keepNext/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t>${xml(heading)}</w:t></w:r></w:p>`;
  const pairedIndexes = new Set<number>();
  let drawingId = images.length;
  const pairCell = (label: string, index: number) =>
    `<w:tc><w:tcPr><w:tcW w:w="4600" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>${label}</w:t></w:r></w:p>${imageBlock(index, ++drawingId, 2743200, 4114800)}</w:tc>`;
  const pairInputs =
    revision.content.photoLayoutVersion === 2 ? revision.content.workflowSnapshot?.inputs : [];
  const pairTables = (pairInputs ?? [])
    .filter((entry) => entry.payload.source.startsWith("photo-comparison:"))
    .map((entry, index) => {
      const comparison = PhotoComparisonSchema.parse(JSON.parse(entry.payload.decision));
      const earlier = indexById.get(`media:${comparison.beforeId}`);
      const later = indexById.get(`media:${comparison.afterId}`);
      if (earlier === undefined || later === undefined) return "";
      pairedIndexes.add(earlier);
      pairedIndexes.add(later);
      return (
        imagePageHeading(`Fotopar ${index + 1}`) +
        '<w:tbl><w:tblPr><w:tblW w:w="9200" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="4600"/><w:gridCol w:w="4600"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>' +
        pairCell("Tidligere optagelse", earlier) +
        pairCell("Senere optagelse", later) +
        "</w:tr></w:tbl>"
      );
    })
    .join("");
  const imageParagraphs =
    images
      .map((image, index) =>
        pairedIndexes.has(index)
          ? ""
          : imagePageHeading(reportImageHeading(revision, image)) +
            imageBlock(index, index + 1, 5943600, 7315200),
      )
      .join("") + pairTables;
  files["[Content_Types].xml"] =
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
  files["_rels/.rels"] =
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
  files["word/_rels/document.xml.rels"] =
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${images.map((image, i) => `<Relationship Id="image${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i}.${image.format}"/>`).join("")}</Relationships>`;
  files["word/document.xml"] =
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${paragraphs}${imageParagraphs}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`;
  return zipFiles(files);
}
export function buildReportCsv(revision: ReportRevision): string {
  const source = reportWorkOrderDataBasis(revision.content);
  const classified = source && source.kind !== "unknown";
  const reviewedPhotos = revision.content.sources.some((s) => s.photoPointReview);
  const mapNumbers = reportPhotoMapNumbers(revision.content);
  const atlasPoints = numberedAtlasMapPoints(revision.content, mapNumbers);
  const atlasById = new Map(atlasPoints.map((point) => [point.sourceId, point]));
  const hasRiverMatches = atlasPoints.some((point) => point.nearestWatercourse !== undefined);
  const pin = revision.content.workOrderApproval;
  const cell = (v: unknown) =>
    `"${String(v ?? "")
      .replace(/^[=+@-]/, "'$&")
      .replace(/"/g, '""')}"`;
  const rows: unknown[][] = [
    [
      "report_id",
      "revision",
      "source_id",
      "title",
      "kind",
      "captured_at",
      "longitude",
      "latitude",
      "method",
      "source_version",
      "original_sha256",
      ...(mapNumbers.size ? ["map_number"] : []),
      ...(hasRiverMatches
        ? ["nearest_watercourse", "position_flag", "camera_to_watercourse_line_m"]
        : []),
      ...(classified ? ["execution_data_basis", "execution_revision_id"] : []),
      ...(reviewedPhotos
        ? [
            "local_capture_date",
            "photo_review_id",
            "photo_review_sha256",
            "binding_id",
            "binding_sha256",
            "original_validation_sha256",
          ]
        : []),
    ],
  ];
  const atlasReferences = atlasPoints.map((point) => ({
    id: point.sourceId,
    title: point.id,
    kind: "atlas_photo_reference",
    capturedAt: null,
    position: point.position,
    method: "Kamera-GPS fra det gemte fotoatlas",
    version: point.atlasChecksum,
    checksum: null,
  }));
  const sources: typeof revision.content.sources = [
    ...revision.content.sources,
    ...atlasReferences,
  ];
  for (const s of sources)
    rows.push([
      revision.report_id,
      revision.version,
      s.id,
      s.title,
      s.kind,
      s.capturedAt,
      s.position?.[0],
      s.position?.[1],
      s.method,
      s.version,
      s.checksum,
      ...(mapNumbers.size ? [mapNumbers.get(s.id)] : []),
      ...(hasRiverMatches
        ? [
            atlasById.get(s.id)?.nearestWatercourse,
            atlasById.get(s.id)?.positionFlag,
            atlasById.get(s.id)?.distanceToLineM,
          ]
        : []),
      ...(classified ? [pin!.executionDataBasis, pin!.executionRevisionId] : []),
      ...(reviewedPhotos
        ? [
            s.localCaptureDate,
            s.photoPointReview?.id,
            s.photoPointReview?.sha256,
            s.photoPointReview?.bindingId,
            s.photoPointReview?.bindingSha256,
            s.photoPointReview?.originalValidationSha256,
          ]
        : []),
    ]);
  return "\ufeff" + rows.map((r) => r.map(cell).join(";")).join("\r\n");
}
export function buildReportGeoJSON(revision: ReportRevision) {
  const source = reportWorkOrderDataBasis(revision.content);
  const mapNumbers = reportPhotoMapNumbers(revision.content);
  const pin = revision.content.workOrderApproval;
  return {
    type: "FeatureCollection",
    report_id: revision.report_id,
    version: revision.version,
    ...(source && source.kind !== "unknown"
      ? {
          execution_data_basis: pin!.executionDataBasis,
          execution_revision_id: pin!.executionRevisionId,
        }
      : {}),
    features: [
      ...(revision.content.natureSurvey?.areas ?? []).map((area, index) => ({
        type: "Feature",
        geometry: area.geometry,
        properties: {
          zone_id: area.id,
          name: area.name,
          method: area.method,
          hectares: area.hectares,
          map_number: index + 1,
        },
      })),
      ...(revision.content.bridgeObservations ?? []).map((row, index) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [row.longitude, row.latitude] },
        properties: {
          observation_id: row.id,
          object_id: row.objectId,
          structure_type: row.structureType,
          observed_at: row.observedAt,
          accuracy_m: row.accuracyM,
          map_number: index + 1,
        },
      })),
      ...revision.content.sources
        .filter((s) => s.position)
        .map((s) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: s.position },
          properties: {
            source_id: s.id,
            title: s.title,
            method: s.method,
            version: s.version,
            checksum: s.checksum,
            ...(mapNumbers.has(s.id) ? { map_number: mapNumbers.get(s.id) } : {}),
            ...(s.photoPointReview
              ? { photo_point_review: s.photoPointReview, local_capture_date: s.localCaptureDate }
              : {}),
          },
        })),
      ...numberedAtlasMapPoints(revision.content, mapNumbers).map((point) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: point.position },
        properties: {
          atlas_evidence_id: point.evidenceId,
          photo_id: point.id,
          map_number: point.number,
          ...(point.nearestWatercourse !== undefined
            ? {
                nearest_watercourse: point.nearestWatercourse,
                position_flag: point.positionFlag,
                camera_to_watercourse_line_m: point.distanceToLineM,
              }
            : {}),
        },
      })),
    ],
  };
}
export async function generateReportFile(
  revision: ReportRevision,
  format: ReportFormat,
  images: ReportImage[] = [],
): Promise<{ bytes: Uint8Array; checksum: string; filename: string; mime: string }> {
  checkWorkOrderExport(revision);
  let bytes: Uint8Array;
  let mime: string;
  if (format === "pdf") {
    // Historical unclassified work orders must remain byte-for-byte reproducible.
    const historical = reportWorkOrderDataBasis(revision.content)?.kind === "unknown";
    const layout = historical ? null : new (await import("@/services/project-report-pdf")).ProjectReportLayout(
      revision.status === "approved" ? "Godkendt rapport" : "Kladde · afventer godkendelse",
    );
    const pdf = layout?.pdf ?? new jsPDF();
    if (revision.content.workflowSnapshot || revision.content.workOrderApproval) {
      // Stable exports from the frozen revision; historical generators are untouched.
      const source = reportWorkOrderDataBasis(revision.content);
      if (source && source.kind !== "unknown") {
        // Classified work-order exports use UTC; legacy exports retain their existing bytes.
        const utc = new Date(revision.created_at).toISOString().slice(0, 19).replace(/[-:T]/g, "");
        pdf.setCreationDate(`D:${utc}+00'00'`);
      } else pdf.setCreationDate(new Date(revision.created_at));
      pdf.setFileId(revision.id.replaceAll("-", "").toUpperCase());
    }
    if (!layout) {
      pdf.addFileToVFS("FreyraReport.ttf", REPORT_FONT);
      pdf.addFont("FreyraReport.ttf", "FreyraReport", "normal");
      pdf.setFont("FreyraReport");
    }
    let y = layout?.y ?? 20;
    const nextPage = () => {
      if (layout) layout.newPage();
      else pdf.addPage();
      y = layout?.y ?? 20;
    };
    const headings = new Set([
      revision.content.title,
      ...revision.content.sections.map((s) => s.title),
      "Kilderegister",
      ...(revision.content.workOrderApproval?.executionRevisionId &&
      revision.content.workOrderApproval.executionDataBasis
        ? ["Udførelsens datagrundlag", reportWorkOrderDataBasis(revision.content)!.label]
        : []),
    ]);
    for (const paragraph of reportLines(revision).slice(layout ? 1 : 0)) {
      const heading = headings.has(paragraph);
      if (heading && y > 245) nextPage();
      const style = () => {
        const size = paragraph === revision.content.title ? 16 : heading ? 12 : 10;
        if (layout) layout.font(heading ? "bold" : "normal", size, heading ? [36,90,56] : undefined);
        else pdf.setFontSize(size);
      };
      if (layout && heading) y += 4;
      style();
      for (const line of pdf.splitTextToSize(paragraph, 170) as string[]) {
        if (y > 275) {
          nextPage();
          style();
        }
        pdf.text(line, 20, y);
        y += heading ? 7 : 5;
      }
    }
    const imagesById = new Map(images.map((image) => [image.id, image]));
    pdf.setFontSize(8);
    const comparisonImages = (revision.content.workflowSnapshot?.inputs ?? [])
      .filter((entry) => entry.payload.source.startsWith("photo-comparison:"))
      .flatMap((entry, index) => {
        const comparison = PhotoComparisonSchema.parse(JSON.parse(entry.payload.decision));
        const earlier = imagesById.get(`media:${comparison.beforeId}`);
        const later = imagesById.get(`media:${comparison.afterId}`);
        if (!earlier || !later) return [];
        const earlierCaption = pdf.splitTextToSize(earlier.caption, 170) as string[];
        const laterCaption = pdf.splitTextToSize(later.caption, 170) as string[];
        if (earlierCaption.length > 14 || laterCaption.length > 14) return [];
        return [{ number: index + 1, earlier, later, earlierCaption, laterCaption }];
      });
    const pairedIds = new Set(
      comparisonImages.flatMap(({ earlier, later }) => [earlier.id, later.id]),
    );
    let atlasY: number | null = null;
    for (const image of images) {
      if (pairedIds.has(image.id)) continue;
      if (revision.content.photoAtlas && image.id.startsWith("atlas:")) {
        pdf.setFontSize(7);
        const lines = pdf.splitTextToSize(image.caption, 94) as string[];
        const scale = Math.min(74 / image.width, 50 / image.height);
        const rowHeight =
          Math.max(image.height * scale, lines.length * 2.9 + (image.sourceUrl ? 5 : 0)) + 9;
        if (rowHeight <= 242) {
          if (atlasY === null || atlasY + rowHeight > 278) {
            pdf.addPage();
            pdf.setFontSize(14);
            pdf.setTextColor(25, 60, 47);
            pdf.text("Freyra · fotobilag", 20, 20);
            pdf.setTextColor(25, 35, 29);
            pdf.setFontSize(7);
            pdf.text(
              "Rapportillustrationer · kamera-GPS er ikke motivposition · artsbud kræver kontrol",
              20,
              26,
            );
            atlasY = 33;
          }
          pdf.addImage(
            image.bytes,
            image.format.toUpperCase(),
            20,
            atlasY,
            image.width * scale,
            image.height * scale,
          );
          pdf.setFontSize(7);
          lines.forEach((line, index) => pdf.text(line, 98, atlasY! + 3 + index * 2.9));
          if (image.sourceUrl)
            pdf.textWithLink(
              "Originalens kildehenvisning (klik)",
              98,
              atlasY + 6 + lines.length * 2.9,
              { url: image.sourceUrl },
            );
          atlasY += rowHeight;
          continue;
        }
      }
      atlasY = null;
      pdf.addPage();
      pdf.setFontSize(16);
      pdf.text(reportImageHeading(revision, image), 20, 22);
      pdf.setFontSize(9);
      const caption = pdf.splitTextToSize(image.caption, 170) as string[];
      const maxHeight = Math.max(60, 230 - Math.min(caption.length * 4, 80));
      const scale = Math.min(170 / image.width, maxHeight / image.height),
        width = image.width * scale,
        height = image.height * scale;
      pdf.addImage(image.bytes, image.format.toUpperCase(), 20, 35, width, height);
      let captionY = 45 + height;
      for (const line of caption) {
        if (captionY > 275) {
          pdf.addPage();
          captionY = 20;
        }
        pdf.text(line, 20, captionY);
        captionY += 4;
      }
    }
    for (const pair of comparisonImages) {
      pdf.addPage();
      pdf.setFontSize(16);
      pdf.text(`Fotopar ${pair.number}`, 20, 22);
      for (const [label, image, caption, y] of [
        ["Tidligere optagelse", pair.earlier, pair.earlierCaption, 32],
        ["Senere optagelse", pair.later, pair.laterCaption, 151],
      ] as const) {
        pdf.setFontSize(10);
        pdf.text(label, 20, y);
        pdf.setFontSize(8);
        const scale = Math.min(170 / image.width, (103 - caption.length * 3.5) / image.height);
        const height = image.height * scale;
        pdf.addImage(
          image.bytes,
          image.format.toUpperCase(),
          20,
          y + 4,
          image.width * scale,
          height,
        );
        caption.forEach((line, i) => pdf.text(line, 20, y + 8 + height + i * 3.5));
      }
    }
    if (layout) layout.footers(`Version ${revision.version} · ${revision.content.title}`);
    else for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
      pdf.setPage(page);
      pdf.setFontSize(8);
      pdf.text(`Freyra | v${revision.version} | ${page}/${pdf.getNumberOfPages()}`, 20, 290);
    }
    bytes = new Uint8Array(pdf.output("arraybuffer"));
    mime = "application/pdf";
  } else if (format === "docx") {
    bytes = buildDocx(revision, images);
    mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  } else if (format === "csv") {
    bytes = encoder.encode(buildReportCsv(revision));
    mime = "text/csv;charset=utf-8";
  } else {
    bytes = encoder.encode(JSON.stringify(buildReportGeoJSON(revision), null, 2));
    mime = "application/geo+json";
  }
  if (!bytes.length) throw new Error("Eksporten gav en tom fil.");
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice().buffer);
  return {
    bytes,
    checksum: Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(""),
    filename: `Freyra-${revision.report_id}-v${revision.version}.${format}`,
    mime,
  };
}
export async function downloadReportFile(
  revision: ReportRevision,
  format: ReportFormat,
  images: ReportImage[] = [],
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const file = await generateReportFile(revision, format, images);
  signal?.throwIfAborted();
  const url = URL.createObjectURL(new Blob([file.bytes.slice().buffer], { type: file.mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return file;
}
