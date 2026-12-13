import { Buffer } from "node:buffer";
import { lookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";

import { del, get, head, list, put, type GetBlobResult } from "@vercel/blob";
import {
  createTaskAttachmentCleanupRepository,
  createTaskAttachmentUploadRepository
} from "@uredan/db";
import sharp from "sharp";
import { Agent, fetch as pinnedFetch } from "undici";

export const MAX_TASK_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_REMOTE_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_TASK_ATTACHMENTS = 20;
export const TASK_ATTACHMENT_THUMBNAIL_EDGE = 64;

const REMOTE_IMAGE_TIMEOUT_MS = 10_000;
const MAX_REMOTE_REDIRECTS = 3;
const BLOCKED_CONTENT_TYPES = new Set([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
  "application/javascript",
  "text/javascript"
]);

export type StoredTaskAttachment = {
  pathname: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
};

export function sanitizeTaskAttachmentFilename(value: string): string {
  const withoutControls = Array.from(value.normalize("NFKC"), (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 31 || codePoint === 127 ? "-" : character;
  }).join("");
  const normalized = withoutControls
    .replace(/[/\\]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
  return normalized || "attachment";
}

/** Every stored path of one attachment starts with this, before its random suffix. */
export function taskAttachmentPathPrefix(input: {
  ownerId: string;
  taskId: string;
  attachmentId: string;
}): string {
  return `task-attachments/${input.ownerId}/${input.taskId}/${input.attachmentId}/`;
}

export function taskAttachmentUploadPath(input: {
  ownerId: string;
  taskId: string;
  attachmentId: string;
  filename: string;
}): string {
  return `${taskAttachmentPathPrefix(input)}${sanitizeTaskAttachmentFilename(input.filename)}`;
}

export function taskAttachmentContentTypeAllowed(contentType: string): boolean {
  const normalized = contentType.split(";", 1)[0]!.trim().toLowerCase();
  return (
    normalized.length > 0 &&
    normalized.length <= 200 &&
    !BLOCKED_CONTENT_TYPES.has(normalized) &&
    !normalized.endsWith("+html")
  );
}

function isPrivateIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value))) return true;
  const [first, second] = octets as [number, number, number, number];
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    first >= 224
  );
}

function isPrivateIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPrivateIpv4(address);
  if (family !== 6) return true;
  const normalized = address.toLowerCase();
  if (
    normalized === "::" ||
    normalized === "::1" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb") ||
    normalized.startsWith("ff")
  ) {
    return true;
  }
  const mappedIpv4 = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  return mappedIpv4 ? isPrivateIpv4(mappedIpv4) : false;
}

export async function assertPublicTaskAttachmentUrl(value: string): Promise<URL> {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443")
  ) {
    throw new Error("The image URL is not allowed.");
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new Error("The image URL is not allowed.");
  }
  if (isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new Error("The image URL is not allowed.");
    return url;
  }
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateIp(address))) {
    throw new Error("The image URL is not allowed.");
  }
  return url;
}

async function fetchPublicTaskAttachmentUrl(url: URL): Promise<{
  response: Response;
  dispatcher: Agent;
}> {
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateIp(address))) {
    throw new Error("The image URL is not allowed.");
  }
  const orderedAddresses = [...addresses].sort((left, right) => left.family - right.family);
  const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
    if (options.all) {
      callback(null, orderedAddresses);
      return;
    }
    const address = orderedAddresses[0]!;
    callback(null, address.address, address.family);
  };
  const dispatcher = new Agent({ connect: { lookup: pinnedLookup } });
  try {
    const response = (await pinnedFetch(url, {
      dispatcher,
      redirect: "manual",
      signal: AbortSignal.timeout(REMOTE_IMAGE_TIMEOUT_MS),
      headers: { Accept: "image/*", "User-Agent": "Uredan task attachment fetcher" }
    })) as unknown as Response;
    return { response, dispatcher };
  } catch (error) {
    await dispatcher.close();
    throw error;
  }
}

function filenameForRemoteImage(url: URL, contentType: string): string {
  const pathnameName = decodeURIComponent(url.pathname.split("/").pop() ?? "");
  if (pathnameName.trim()) return sanitizeTaskAttachmentFilename(pathnameName);
  const extension =
    contentType === "image/png"
      ? "png"
      : contentType === "image/webp"
        ? "webp"
        : contentType === "image/gif"
          ? "gif"
          : contentType === "image/avif"
            ? "avif"
            : "jpg";
  return `pasted-image.${extension}`;
}

async function readBoundedResponse(response: Response, maximumBytes: number): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new Error("The image is larger than 10 MB.");
  }
  if (!response.body) throw new Error("The image could not be read.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maximumBytes) {
      await reader.cancel();
      throw new Error("The image is larger than 10 MB.");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function ingestRemoteTaskImage(input: {
  ownerId: string;
  taskId: string;
  attachmentId: string;
  url: string;
}): Promise<StoredTaskAttachment> {
  let url = await assertPublicTaskAttachmentUrl(input.url);
  for (let redirect = 0; redirect <= MAX_REMOTE_REDIRECTS; redirect += 1) {
    const { response, dispatcher } = await fetchPublicTaskAttachmentUrl(url);
    let bodyConsumed = false;
    try {
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location || redirect === MAX_REMOTE_REDIRECTS) {
          throw new Error("The image redirected too many times.");
        }
        url = await assertPublicTaskAttachmentUrl(new URL(location, url).toString());
        continue;
      }
      if (!response.ok) throw new Error("The image could not be downloaded.");
      const contentType =
        response.headers.get("content-type")?.split(";", 1)[0]?.toLowerCase() ?? "";
      if (!contentType.startsWith("image/") || !taskAttachmentContentTypeAllowed(contentType)) {
        throw new Error("The URL does not point to a supported image.");
      }
      const body = await readBoundedResponse(response, MAX_REMOTE_IMAGE_BYTES);
      bodyConsumed = true;
      if (body.byteLength === 0) throw new Error("The image was empty.");
      const filename = filenameForRemoteImage(url, contentType);
      const blob = await put(
        taskAttachmentUploadPath({
          ownerId: input.ownerId,
          taskId: input.taskId,
          attachmentId: input.attachmentId,
          filename
        }),
        Buffer.from(body),
        {
          access: "private",
          addRandomSuffix: true,
          contentType
        }
      );
      return { pathname: blob.pathname, filename, contentType, sizeBytes: body.byteLength };
    } finally {
      if (!bodyConsumed) await response.body?.cancel().catch(() => undefined);
      await dispatcher.close();
    }
  }
  throw new Error("The image redirected too many times.");
}

/**
 * An uploaded object that can never be finalized: its path, size, or type does not match what its
 * upload authorized. Retrying cannot help, unlike a storage request that failed.
 */
export class UploadedTaskAttachmentInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadedTaskAttachmentInvalidError";
  }
}

export async function verifyUploadedTaskAttachment(
  input: {
    ownerId: string;
    taskId: string;
    attachmentId: string;
    pathname: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
  },
  options: { abortSignal?: AbortSignal } = {}
): Promise<StoredTaskAttachment> {
  if (!input.pathname.startsWith(taskAttachmentPathPrefix(input))) {
    throw new UploadedTaskAttachmentInvalidError("The uploaded attachment path was invalid.");
  }
  if (
    input.sizeBytes < 1 ||
    input.sizeBytes > MAX_TASK_ATTACHMENT_BYTES ||
    !taskAttachmentContentTypeAllowed(input.contentType)
  ) {
    throw new UploadedTaskAttachmentInvalidError("The uploaded attachment was invalid.");
  }
  const metadata = await head(
    input.pathname,
    options.abortSignal ? { abortSignal: options.abortSignal } : undefined
  );
  const contentType = metadata.contentType.split(";", 1)[0]!.toLowerCase();
  if (
    metadata.pathname !== input.pathname ||
    metadata.size !== input.sizeBytes ||
    contentType !== input.contentType.toLowerCase() ||
    !taskAttachmentContentTypeAllowed(contentType)
  ) {
    throw new UploadedTaskAttachmentInvalidError(
      "The uploaded attachment did not match its authorization."
    );
  }
  return {
    pathname: metadata.pathname,
    filename: sanitizeTaskAttachmentFilename(input.filename),
    contentType,
    sizeBytes: metadata.size
  };
}

export async function readPrivateTaskAttachment(pathname: string): Promise<GetBlobResult | null> {
  return get(pathname, { access: "private" });
}

export async function createPrivateTaskAttachmentThumbnail(
  stream: ReadableStream<Uint8Array>
): Promise<Uint8Array> {
  const bytes = Buffer.from(await new Response(stream).arrayBuffer());
  const thumbnail = await sharp(bytes, {
    animated: false,
    limitInputPixels: 40_000_000
  })
    .rotate()
    .resize(TASK_ATTACHMENT_THUMBNAIL_EDGE, TASK_ATTACHMENT_THUMBNAIL_EDGE, {
      fit: "cover",
      position: "attention"
    })
    .webp({ quality: 55, effort: 4 })
    .toBuffer();
  return new Uint8Array(thumbnail);
}

export async function deletePrivateTaskAttachment(pathname: string): Promise<void> {
  await del(pathname);
}

export async function prepareTaskAttachmentAccountDeletion(ownerId: string): Promise<void> {
  await createTaskAttachmentCleanupRepository().prepareOwnerDeletion(ownerId);
}

export async function finalizeTaskAttachmentAccountDeletion(ownerId: string): Promise<void> {
  await createTaskAttachmentCleanupRepository().activateOwner(ownerId);
}

export async function drainTaskAttachmentCleanup(limit = 100): Promise<{
  deleted: number;
  failed: number;
  hasMore: boolean;
}> {
  const repository = createTaskAttachmentCleanupRepository();
  const rows = await repository.list(limit + 1);
  let deleted = 0;
  let failed = 0;
  for (const row of rows.slice(0, limit)) {
    try {
      await deletePrivateTaskAttachment(row.pathname);
      await repository.complete(row.pathname);
      deleted += 1;
    } catch {
      await repository.fail(row.pathname, "blob_delete_failed");
      failed += 1;
    }
  }
  return { deleted, failed, hasMore: rows.length > limit };
}

/**
 * How long after an attachment's last upload token the sweep leaves its prefix alone: the token's
 * 10 minutes, and time for an upload that started with it to finish.
 */
export const TASK_ATTACHMENT_UPLOAD_SWEEP_GRACE_MS = 60 * 60 * 1_000;

/** Every stored object under one attachment's prefix. */
async function listPrivateTaskAttachmentPrefix(prefix: string): Promise<string[]> {
  const pathnames: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix, cursor, limit: 1_000 });
    pathnames.push(...page.blobs.map(({ pathname }) => pathname));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return pathnames;
}

/**
 * The retried-upload sweep (ADR 0056, "Retry"). Each upload token stores a new object under the
 * attachment's prefix, and its add records one. Once the grace period has passed since a prefix's
 * last token, the sweep forgets every prefix whose only token's object was recorded, then lists
 * up to `limit` others: it deletes every object but the recorded one, or all of them once the
 * attachment was removed or the account deleted. A prefix whose add is not recorded yet waits,
 * so a device that is still offline can send it. A failed prefix stays for the next run.
 *
 * It fails safe twice:
 *
 * - When the listing does not hold the recorded pathname exactly, it deletes nothing under that
 *   prefix, counts it as `unmatched`, and forgets it, so the recorded file is never deleted and
 *   the prefix never holds up later runs.
 * - Right before each delete it reads the prefix again. If a token was issued, or the attachment
 *   was recorded, removed, or recorded again since the listing, it stops there, counts the
 *   prefix as `changed`, and leaves it for the next run.
 */
export async function sweepRetriedTaskAttachmentUploads(
  limit = 50,
  now = new Date()
): Promise<{
  settled: number;
  swept: number;
  deleted: number;
  unmatched: number;
  changed: number;
  failed: number;
  hasMore: boolean;
}> {
  const repository = createTaskAttachmentUploadRepository();
  const before = new Date(now.getTime() - TASK_ATTACHMENT_UPLOAD_SWEEP_GRACE_MS);
  const settled = await repository.settleSingleUploads(before);
  const due = await repository.listDue(before, limit + 1);
  let swept = 0;
  let deleted = 0;
  let unmatched = 0;
  let changed = 0;
  let failed = 0;
  for (const upload of due.slice(0, limit)) {
    try {
      const pathnames = await listPrivateTaskAttachmentPrefix(taskAttachmentPathPrefix(upload));
      if (upload.keep !== null && !pathnames.includes(upload.keep)) {
        unmatched += 1;
        await repository.complete(upload);
        continue;
      }
      let unchanged = true;
      for (const pathname of pathnames) {
        if (pathname === upload.keep) continue;
        const current = await repository.recheck(upload);
        if (
          !current ||
          current.issuedCount !== upload.issuedCount ||
          current.keep !== upload.keep
        ) {
          unchanged = false;
          break;
        }
        await deletePrivateTaskAttachment(pathname);
        deleted += 1;
      }
      if (!unchanged) {
        changed += 1;
        continue;
      }
      await repository.complete(upload);
      swept += 1;
    } catch {
      failed += 1;
    }
  }
  return { settled, swept, deleted, unmatched, changed, failed, hasMore: due.length > limit };
}
