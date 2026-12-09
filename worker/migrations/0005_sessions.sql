-- A09-3 (S1): серверт хадгалах session — logout хийхэд мөрийг устгаж cookie-г хүчингүй болгоно.
-- Cookie: `v2.<id>.<exp>.<hmac>`; шалгалт = HMAC + `SELECT 1 FROM sessions WHERE id = ? AND exp > ?`.
-- Бизнесийн өгөгдөл биш → change_log-д бичихгүй; дууссан мөрийг login үед Worker өөрөө устгана.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  exp INTEGER NOT NULL -- unix секунд (UTC)
);
CREATE INDEX idx_sessions_exp ON sessions (exp);
