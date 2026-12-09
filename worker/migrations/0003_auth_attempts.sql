-- A01-2: нэвтрэх буруу оролдлого (PRD §4.1 — нэг IP-с 10 минутад 5 буруу → түр хаана).
-- Бизнесийн өгөгдөл биш → change_log-д бичихгүй; 10 минутаас хуучин мөрийг Worker өөрөө устгана.
CREATE TABLE auth_attempts (
  ip TEXT NOT NULL,
  at INTEGER NOT NULL -- unix секунд (UTC)
);
CREATE INDEX idx_auth_attempts_ip_at ON auth_attempts (ip, at);
CREATE INDEX idx_auth_attempts_at ON auth_attempts (at);
