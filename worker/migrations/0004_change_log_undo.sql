-- 0004_change_log_undo (A04-3, PRD §6.2 «Нэг товчоор буцаах»): undo-д хэрэгтэй change_log талбарууд.
--  date    — өөрчлөгдсөн мөрийн огноо (stays: 'YYYY-MM-DD'); бусад мөрөнд NULL
--  row_key — ажилтан бус мөрийн түлхүүр (rooms.room_no, shift_schedule.shift_code, stay_codes.code, driver_types.code …)
--  op_id   — нэг үйлдэл (нэг db.batch) = нэг op_id; «сүүлийн засвар»-ыг бүхлээр нь буцаахад
--  undone  — 1 = буцаагдсан (буцаалт өөрөө шинэ мөр: action 'undo', undo_of = буцаасан op_id эсвэл 'import:<id>')
ALTER TABLE change_log ADD COLUMN date TEXT;
ALTER TABLE change_log ADD COLUMN row_key TEXT;
ALTER TABLE change_log ADD COLUMN op_id TEXT;
ALTER TABLE change_log ADD COLUMN undone INTEGER NOT NULL DEFAULT 0 CHECK (undone IN (0,1));
ALTER TABLE change_log ADD COLUMN undo_of TEXT;

-- Өмнөх мөрүүд: stays-ийн огноог field ('stays.YYYY-MM-DD')-ээс; op_id = id (тус бүр нэг үйлдэл)
UPDATE change_log SET date = substr(field, 8, 10) WHERE field LIKE 'stays.____-__-__';
UPDATE change_log SET op_id = 'legacy:' || id WHERE op_id IS NULL;

CREATE INDEX idx_change_log_op ON change_log(op_id);
CREATE INDEX idx_change_log_import ON change_log(import_id);

-- (employee_id индекс 0001-д бий; D1-д индекс бүр бичилтийн тоог нэмдэг тул цөөн байлгана)
