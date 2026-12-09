import type { ApiErrorBody, ConflictBody, ConflictItem } from '@/domain/types/api';

/** API-ийн алдаа (400/401/404/422/429/500). `code` = ApiErrorBody.error.code эсвэл `network`. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get isNetwork() {
    return this.code === 'network';
  }
}

/** 409 — серверийн мөр шинэ (PRD §6.1). UI шинэ утгыг харуулж «дарах / болих» асууна. */
export class ConflictError extends ApiError {
  readonly conflicts: ConflictItem[];

  constructor(body: ConflictBody) {
    super(409, 'conflict', body.error.message);
    this.name = 'ConflictError';
    this.conflicts = body.conflicts;
  }
}

export function isApiErrorBody(v: unknown): v is ApiErrorBody {
  return !!v && typeof v === 'object' && 'error' in v && typeof (v as ApiErrorBody).error?.code === 'string';
}

export function isConflictBody(v: unknown): v is ConflictBody {
  return isApiErrorBody(v) && (v as unknown as ConflictBody).error.code === 'conflict' && Array.isArray((v as unknown as ConflictBody).conflicts);
}

/** Хэрэглэгчид харуулах монгол тайлбар. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.isNetwork) return 'Сүлжээнд холбогдсонгүй. Дахин оролдоно уу.';
    if (e.status === 401) return 'Нэвтрэх хугацаа дууссан. Дахин нэвтэрнэ үү.';
    if (e.status === 429) return 'Хэт олон оролдлого. Түр хүлээгээд дахин оролдоно уу.';
    if (e.status >= 500 && !e.message) return 'Серверийн алдаа. Дахин оролдоно уу.';
    return e.message || 'Алдаа гарлаа.';
  }
  if (e instanceof Error && e.message) return e.message;
  return 'Алдаа гарлаа.';
}
