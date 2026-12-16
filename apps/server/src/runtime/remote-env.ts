// cloud-pi: new file. ExecutionEnv whose filesystem and shell operations run on the attached client.
import type { Context } from "@earendil-works/chord/context";
import {
  ExecutionError,
  type ExecutionEnv,
  type ExecutionErrorCode,
  type FileErrorCode,
  FileError,
  type FileInfo,
  type FileListEntry,
  type FileListing,
  type FileWatcher,
  type ListFilesOptions,
  type Result,
  type ShellExecOptions,
  type ShellExecResult,
  type ShellOutputInfo,
  type TextLineReader,
  type BinaryReader,
  type DirReader,
  type LineScan,
} from "@earendil-works/pi-durable/env";
import type { RuntimeReply } from "@cloud-pi/protocol";
import type { Attachment } from "./attachment.ts";

interface WireError {
  name: string;
  code: string;
  message: string;
  path?: string;
}

function fileError(error: WireError): FileError {
  return new FileError((error.code || "unknown") as FileErrorCode, error.message, error.path);
}

function executionError(error: WireError): ExecutionError {
  return new ExecutionError((error.code || "unknown") as ExecutionErrorCode, error.message);
}

function failed(error: unknown, fallback: "file" | "exec"): { ok: false; error: WireError } {
  if (error instanceof FileError) {
    return {
      ok: false,
      error: {
        name: "FileError",
        code: error.code,
        message: error.message,
        ...(error.path ? { path: error.path } : {}),
      },
    };
  }
  if (error instanceof ExecutionError) {
    return { ok: false, error: { name: "ExecutionError", code: error.code, message: error.message } };
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    error: {
      name: fallback === "exec" ? "ExecutionError" : "FileError",
      code: fallback === "exec" ? "unknown" : "unknown",
      message,
    },
  };
}

function asFileResult<T>(value: T): Result<T, FileError> {
  return { ok: true, value };
}

function asFileFailure(error: unknown): Result<never, FileError> {
  const wire = failed(error, "file");
  return { ok: false, error: fileError(wire.error) };
}

function extractBase64(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const base64 = (value as { base64?: unknown }).base64;
  return typeof base64 === "string" ? base64 : undefined;
}

function extractHandle(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const handle = (value as { handle?: unknown }).handle;
  return typeof handle === "string" && handle.length > 0 ? handle : undefined;
}

class RemoteBinaryReader implements BinaryReader {
  #env: RemoteExecutionEnv;
  #handle: string;
  constructor(env: RemoteExecutionEnv, handle: string) {
    this.#env = env;
    this.#handle = handle;
  }
  async info(_context: Context): Promise<Result<FileInfo, FileError>> {
    return this.#env.fileResult("reader.info", { handle: this.#handle }, _context);
  }
  async read(offset: number, length: number, _context: Context): Promise<Result<Uint8Array, FileError>> {
    const result = await this.#env.fileResult("reader.read", { handle: this.#handle, offset, length }, _context);
    if (!result.ok) return result;
    const base64 = extractBase64(result.value);
    if (base64 === undefined) return asFileFailure(new Error("invalid client binary result"));
    return asFileResult(new Uint8Array(Buffer.from(base64, "base64")));
  }
  async scanLines(
    options: { startLine: number; endLine?: number },
    _context: Context,
  ): Promise<Result<LineScan, FileError>> {
    return this.#env.fileResult("reader.scanLines", { handle: this.#handle, options }, _context);
  }
  async close(_context: Context): Promise<void> {
    await this.#env.call("reader.close", { handle: this.#handle }, undefined, _context);
  }
}

class RemoteTextLineReader implements TextLineReader {
  #env: RemoteExecutionEnv;
  #handle: string;
  constructor(env: RemoteExecutionEnv, handle: string) {
    this.#env = env;
    this.#handle = handle;
  }
  async readLine(_context: Context): Promise<Result<{ text: string; terminated: boolean } | undefined, FileError>> {
    return this.#env.fileResult("lineReader.readLine", { handle: this.#handle }, _context);
  }
  async close(_context: Context): Promise<void> {
    await this.#env.call("lineReader.close", { handle: this.#handle }, undefined, _context);
  }
}

class RemoteDirReader implements DirReader {
  #env: RemoteExecutionEnv;
  #handle: string;
  constructor(env: RemoteExecutionEnv, handle: string) {
    this.#env = env;
    this.#handle = handle;
  }
  async next(
    maxEntries: number,
    _context: Context,
  ): Promise<Result<{ entries: FileInfo[]; done: boolean }, FileError>> {
    return this.#env.fileResult("dirReader.next", { handle: this.#handle, maxEntries }, _context);
  }
  async close(_context: Context): Promise<void> {
    await this.#env.call("dirReader.close", { handle: this.#handle }, undefined, _context);
  }
}

export class RemoteExecutionEnv implements ExecutionEnv {
  readonly id: string;
  readonly cwd: string;
  #attachment: Attachment;
  constructor(attachment: Attachment, cwd: string) {
    this.#attachment = attachment;
    this.id = `client:${attachment.clientId}`;
    this.cwd = cwd;
  }

  async call(
    method: string,
    args: unknown,
    onProgress?: (result: RuntimeReply) => void,
    context?: Context,
  ): Promise<unknown> {
    return await this.#attachment.envCall(method, args, onProgress, context);
  }

  async fileResult<T>(method: string, args: unknown, context?: Context): Promise<Result<T, FileError>> {
    try {
      const raw = (await this.call(method, args, undefined, context)) as
        | { ok: true; value: T }
        | { ok: false; error: WireError };
      if (!raw || typeof raw !== "object") return asFileFailure(new Error("invalid client result"));
      if (raw.ok) return asFileResult(raw.value);
      return { ok: false, error: fileError(raw.error) };
    } catch (error) {
      return asFileFailure(error);
    }
  }

  async absolutePath(path: string, _context: Context): Promise<Result<string, FileError>> {
    return this.fileResult("absolutePath", { path }, _context);
  }
  async joinPath(parts: string[], _context: Context): Promise<Result<string, FileError>> {
    return this.fileResult("joinPath", { parts }, _context);
  }
  async readTextFile(path: string, _context: Context): Promise<Result<string, FileError>> {
    return this.fileResult("readTextFile", { path }, _context);
  }
  async readTextLines(
    path: string,
    options: { maxLines?: number } | undefined,
    _context: Context,
  ): Promise<Result<string[], FileError>> {
    return this.fileResult("readTextLines", { path, options }, _context);
  }
  async readBinaryFile(path: string, _context: Context): Promise<Result<Uint8Array, FileError>> {
    const result = await this.fileResult<{ base64: string }>("readBinaryFile", { path }, _context);
    if (!result.ok) return result;
    const base64 = extractBase64(result.value);
    return base64 !== undefined
      ? asFileResult(new Uint8Array(Buffer.from(base64, "base64")))
      : asFileFailure(new Error("invalid client binary result"));
  }
  async openBinaryReader(
    path: string,
    options: { noFollow?: boolean } | undefined,
    _context: Context,
  ): Promise<Result<BinaryReader, FileError>> {
    const result = await this.fileResult<{ handle: string }>("openBinaryReader", { path, options }, _context);
    if (!result.ok) return result;
    const handle = extractHandle(result.value);
    return handle !== undefined
      ? asFileResult(new RemoteBinaryReader(this, handle))
      : asFileFailure(new Error("invalid client reader handle"));
  }
  async openTextLineReader(path: string, _context: Context): Promise<Result<TextLineReader, FileError>> {
    const result = await this.fileResult<{ handle: string }>("openTextLineReader", { path }, _context);
    if (!result.ok) return result;
    const handle = extractHandle(result.value);
    return handle !== undefined
      ? asFileResult(new RemoteTextLineReader(this, handle))
      : asFileFailure(new Error("invalid client reader handle"));
  }
  async writeFile(path: string, content: string | Uint8Array, _context: Context): Promise<Result<void, FileError>> {
    return this.fileResult(
      "writeFile",
      {
        path,
        content: typeof content === "string" ? content : { base64: Buffer.from(content).toString("base64") },
      },
      _context,
    );
  }
  async appendFile(path: string, content: string | Uint8Array, _context: Context): Promise<Result<void, FileError>> {
    return this.fileResult(
      "appendFile",
      {
        path,
        content: typeof content === "string" ? content : { base64: Buffer.from(content).toString("base64") },
      },
      _context,
    );
  }
  async truncateFile(path: string, size: number, _context: Context): Promise<Result<void, FileError>> {
    return this.fileResult("truncateFile", { path, size }, _context);
  }
  async flushFile(path: string, _context: Context): Promise<Result<void, FileError>> {
    return this.fileResult("flushFile", { path }, _context);
  }
  async flushDir(path: string, _context: Context): Promise<Result<void, FileError>> {
    return this.fileResult("flushDir", { path }, _context);
  }
  async renameFile(sourcePath: string, destinationPath: string, _context: Context): Promise<Result<void, FileError>> {
    return this.fileResult("renameFile", { sourcePath, destinationPath }, _context);
  }
  async fileInfo(path: string, _context: Context): Promise<Result<FileInfo, FileError>> {
    return this.fileResult("fileInfo", { path }, _context);
  }
  async listDir(path: string, _context: Context): Promise<Result<FileInfo[], FileError>> {
    return this.fileResult("listDir", { path }, _context);
  }
  async listFiles(
    path: string,
    options: ListFilesOptions | undefined,
    _context: Context,
  ): Promise<Result<FileListing, FileError>> {
    return this.fileResult("listFiles", { path, options }, _context);
  }
  async openDirReader(path: string, _context: Context): Promise<Result<DirReader, FileError>> {
    const result = await this.fileResult<{ handle: string }>("openDirReader", { path }, _context);
    if (!result.ok) return result;
    const handle = extractHandle(result.value);
    return handle !== undefined
      ? asFileResult(new RemoteDirReader(this, handle))
      : asFileFailure(new Error("invalid client reader handle"));
  }
  async watch(): Promise<Result<FileWatcher, FileError>> {
    return { ok: false, error: new FileError("not_supported", "remote file watching is not supported") };
  }
  async canonicalPath(path: string, _context: Context): Promise<Result<string, FileError>> {
    return this.fileResult("canonicalPath", { path }, _context);
  }
  async exists(path: string, _context: Context): Promise<Result<boolean, FileError>> {
    return this.fileResult("exists", { path }, _context);
  }
  async createDir(
    path: string,
    options: { recursive?: boolean } | undefined,
    _context: Context,
  ): Promise<Result<void, FileError>> {
    return this.fileResult("createDir", { path, options }, _context);
  }
  async remove(
    path: string,
    options: { recursive?: boolean; force?: boolean } | undefined,
    _context: Context,
  ): Promise<Result<void, FileError>> {
    return this.fileResult("remove", { path, options }, _context);
  }
  async createTempDir(prefix: string | undefined, _context: Context): Promise<Result<string, FileError>> {
    return this.fileResult("createTempDir", { prefix }, _context);
  }
  async createTempFile(
    options: { prefix?: string; suffix?: string } | undefined,
    _context: Context,
  ): Promise<Result<string, FileError>> {
    return this.fileResult("createTempFile", { options }, _context);
  }
  async cleanup(_context: Context): Promise<void> {
    await this.call("cleanup", {}, undefined, _context).catch(() => {});
  }
  async exec(
    command: string | readonly string[],
    options: ShellExecOptions | undefined,
    _context: Context,
  ): Promise<Result<ShellExecResult, ExecutionError>> {
    try {
      const wireOptions = options
        ? {
            cwd: options.cwd,
            env: options.env,
            inheritEnv: options.inheritEnv,
            timeout: options.timeout,
            spill: options.spill,
            window: options.window,
          }
        : undefined;
      const raw = (await this.call(
        "exec",
        { command, options: wireOptions },
        result => {
          if (result.command === "env.invoke" && result.payload.phase === "progress") {
            options?.onOutput?.(result.payload.chunk, _context, {
              stream: result.payload.stream,
              ...(result.payload.skipped ? { skipped: result.payload.skipped } : {}),
            } as ShellOutputInfo);
          }
        },
        _context,
      )) as { ok: true; value: ShellExecResult } | { ok: false; error: WireError };
      if (raw?.ok) return { ok: true, value: raw.value };
      return {
        ok: false,
        error: executionError(
          raw?.error ?? { name: "ExecutionError", code: "unknown", message: "invalid client result" },
        ),
      };
    } catch (error) {
      const wire = failed(error, "exec");
      return { ok: false, error: executionError(wire.error) };
    }
  }
}
