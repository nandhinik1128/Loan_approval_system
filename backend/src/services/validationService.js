import path from 'path';

const allowedMimeTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const allowedExtensions = new Set(['.pdf', '.jpg', '.jpeg', '.png']);

const slugify = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export function buildDocumentChecklist(catalog, filesByField = {}, existing = []) {
  const checklist = [];

  for (const group of catalog) {
    for (const document of group.documents) {
      const existingDocument = existing.find((item) => item.id === document.id);
      const file = filesByField[document.id];

      // A fresh upload replaces the previous attempt completely: stale flags and an old admin "mismatch" verdict
      // must not stick to a corrected document. Without a new file the previous state is carried over untouched.
      let status = file ? 'uploaded' : existingDocument?.status || 'missing';
      let flagReasons = file ? [] : existingDocument?.flagReasons || [];

      if (file) {
        const extension = path.extname(file.originalname).toLowerCase();
        // The catalogue's own filenameHint is `<id>.pdf`, so both the id and the label must be accepted as a match
        // (the original label-only comparison flagged files that followed the app's own naming instruction).
        const expectedSlugs = [slugify(document.id), slugify(document.label)];
        const actualSlug = slugify(path.basename(file.originalname, extension));

        if (!allowedMimeTypes.has(file.mimetype)) {
          status = 'flagged';
          flagReasons = [...flagReasons, 'Unsupported file type'];
        }

        if (file.size > document.maxSizeMb * 1024 * 1024) {
          status = 'flagged';
          flagReasons = [...flagReasons, `File exceeds ${document.maxSizeMb}MB limit`];
        }

        if (!allowedExtensions.has(extension)) {
          status = 'flagged';
          flagReasons = [...flagReasons, 'File extension must be PDF, JPG, JPEG, or PNG'];
        }

        if (!expectedSlugs.some((expected) => actualSlug.includes(expected) || (actualSlug && expected.includes(actualSlug)))) {
          status = 'flagged';
          flagReasons = [...flagReasons, `Filename must match document type: ${document.id}`];
        }
      }

      checklist.push({
        id: document.id,
        groupTitle: group.title,
        label: document.label,
        required: document.required,
        optional: document.optional,
        instructions: document.instructions,
        filenameHint: document.filenameHint,
        allowedFormats: document.allowedFormats,
        maxSizeMb: document.maxSizeMb,
        status,
        flagReasons: Array.from(new Set(flagReasons)),
        uploadedAt: file ? new Date().toISOString() : existingDocument?.uploadedAt || null,
        // Evidence collected earlier survives until the document is replaced.
        ...(existingDocument && !file
          ? {
              originalName: existingDocument.originalName,
              mimeType: existingDocument.mimeType,
              fileSize: existingDocument.fileSize,
              fileSha256: existingDocument.fileSha256,
              verification: existingDocument.verification
            }
          : {})
      });
    }
  }

  return checklist;
}

export function summarizeChecklist(checklist) {
  return checklist.reduce(
    (summary, document) => {
      summary.total += 1;
      if (document.required) summary.required += 1;
      if (document.status === 'uploaded') summary.uploaded += 1;
      // Only *required* documents can block an application; optional ones (passport, KCC...) never do.
      if (document.status === 'missing' && document.required) summary.missing += 1;
      if (document.status === 'flagged') summary.flagged += 1;
      return summary;
    },
    { total: 0, required: 0, uploaded: 0, missing: 0, flagged: 0 }
  );
}
