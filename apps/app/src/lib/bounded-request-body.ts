export class BoundedRequestBodyError extends Error {
  constructor() {
    super("The request body is invalid.");
    this.name = "BoundedRequestBodyError";
  }
}

export async function boundedRequestText(request: Request, maximumBytes = 4_096): Promise<string> {
  const declaredLength = request.headers.get("content-length");
  if (
    declaredLength !== null &&
    (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maximumBytes)
  ) {
    throw new BoundedRequestBodyError();
  }
  if (!request.body) throw new BoundedRequestBodyError();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    total += result.value.byteLength;
    if (total > maximumBytes) {
      await reader.cancel();
      throw new BoundedRequestBodyError();
    }
    chunks.push(result.value);
  }
  if (total === 0) throw new BoundedRequestBodyError();

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new BoundedRequestBodyError();
  }
}
