import { describe, expect, it } from 'vitest';
import { lookupToken, matchesFilters, matchesSearch, parseSearch, searchRank } from './employees';
import { latestRow } from './stays';
import { groupOccupants } from './rooms';

const emp = (id: number, emp_code: string | null, surname: string | null, name: string, extra: Partial<{ raw_id: string | null; active: 0 | 1; current_room_no: string | null }> = {}) => ({
  id,
  emp_code,
  surname,
  name,
  raw_id: extra.raw_id ?? null,
  active: extra.active ?? 1,
  current_room_no: extra.current_room_no ?? null,
});

const people = [
  emp(1, '02103', 'Бат', 'Дорж', { current_room_no: '801' }),
  emp(2, '18408', 'Болд', 'Сүх', { raw_id: 'S18408' }),
  emp(3, null, null, 'Тэмүүлэн', { raw_id: 'NEW10.28' }),
  emp(4, null, 'Ган', 'Эрдэнэ'),
  emp(5, null, 'Ган', 'Эрдэнэ', { active: 0 }),
  emp(6, '2103', 'Өөр', 'Хүн'),
];

describe('parseSearch / matchesSearch (ухаалаг хайлт)', () => {
  it('ID: эхний тэггүй, хэсэгчлэн; угтвартай ID ч', () => {
    expect(parseSearch('02103')).toEqual({ digits: ['2103'], words: [] });
    expect(parseSearch('S18408')).toEqual({ digits: ['18408'], words: [] });
    expect(people.filter((e) => matchesSearch(e, parseSearch('0210'))).map((e) => e.id)).toEqual([1, 6]);
    expect(people.filter((e) => matchesSearch(e, parseSearch('840'))).map((e) => e.id)).toEqual([2]);
  });
  it('тоо → өрөөний дугаар яг', () => {
    expect(people.filter((e) => matchesSearch(e, parseSearch('801'))).map((e) => e.id)).toEqual([1]);
  });
  it('нэр: том жижиг үсэг, дараалал хамаарахгүй, хэсэгчлэн', () => {
    expect(people.filter((e) => matchesSearch(e, parseSearch('дорж БАТ'))).map((e) => e.id)).toEqual([1]);
    expect(people.filter((e) => matchesSearch(e, parseSearch('эрд'))).map((e) => e.id)).toEqual([4, 5]);
    expect(people.filter((e) => matchesSearch(e, parseSearch('ган сүх'))).map((e) => e.id)).toEqual([]);
  });
  it('NEW10 зэрэг тэмдэг → raw_id-аар текстээр', () => {
    expect(parseSearch('new10')).toEqual({ digits: [], words: ['new10'] });
    expect(people.filter((e) => matchesSearch(e, parseSearch('new10'))).map((e) => e.id)).toEqual([3]);
  });
  it('хоосон хайлт бүгдийг', () => {
    expect(people.filter((e) => matchesSearch(e, parseSearch(''))).length).toBe(people.length);
  });
  it('эрэмбэ: ID яг таарсан түрүүнд', () => {
    const s = parseSearch('2103');
    expect(searchRank(people[0], s)).toBe(0);
    expect(searchRank(emp(9, '21030', 'a', 'b'), s)).toBe(1);
  });
});

describe('lookupToken (олон мөр буулгах)', () => {
  it('ID яг (эхний тэггүй); давхар ID → ambiguous', () => {
    expect(lookupToken('18408', people)).toMatchObject({ kind: 'found', employee: { id: 2 } });
    expect(lookupToken('S18408', people)).toMatchObject({ kind: 'found', employee: { id: 2 } });
    const r = lookupToken('2103', people);
    expect(r.kind).toBe('ambiguous');
    expect(lookupToken('210', people).kind).toBe('not_found');
  });
  it('«овог нэр» аль ч дараалал, ганц «нэр»', () => {
    expect(lookupToken('бат  дорж', people)).toMatchObject({ kind: 'found', employee: { id: 1 } });
    expect(lookupToken('Дорж Бат', people)).toMatchObject({ kind: 'found', employee: { id: 1 } });
    expect(lookupToken('Тэмүүлэн', people)).toMatchObject({ kind: 'found', employee: { id: 3 } });
  });
  it('олон таарвал идэвхтэй ганц нь сонгогдоно', () => {
    expect(lookupToken('Ган Эрдэнэ', people)).toMatchObject({ kind: 'found', employee: { id: 4 } });
    const both = [...people, emp(7, null, 'Ган', 'Эрдэнэ')];
    expect(lookupToken('Ган Эрдэнэ', both)).toMatchObject({ kind: 'ambiguous' });
  });
  it('хоосон → not_found', () => {
    expect(lookupToken('  ', people).kind).toBe('not_found');
  });
});

describe('туслахууд', () => {
  it('latestRow', () => {
    expect(latestRow([])).toBeNull();
    expect(latestRow([{ updated_at: '2026-12-01T00:00:00.000Z' }, { updated_at: '2026-12-02T00:00:00.000Z' }])).toEqual({
      updated_at: '2026-12-02T00:00:00.000Z',
    });
  });
  it('groupOccupants', () => {
    const o = (employee_id: number, room_no: string) => ({ employee_id, room_no, code: 'R', emp_code: null, surname: null, name: 'x', shift_code: null, next_code: null });
    const m = groupOccupants([o(1, '801'), o(2, '802'), o(3, '801')]);
    expect(m.get('801')!.map((x) => x.employee_id)).toEqual([1, 3]);
    expect(m.get('802')!.length).toBe(1);
  });
});

describe('matchesFilters (no_room / no_id / no_shift, AND)', () => {
  const list = [
    { id: 1, emp_code: '02103', shift_code: 'A', current_room_no: '801' },
    { id: 2, emp_code: null, shift_code: 'A', current_room_no: null },
    { id: 3, emp_code: '18408', shift_code: null, current_room_no: null },
    { id: 4, emp_code: null, shift_code: null, current_room_no: '802' },
  ];
  const ids = (f: Parameters<typeof matchesFilters>[1]) => list.filter((e) => matchesFilters(e, f)).map((e) => e.id);
  it('шүүлтүүргүй бол бүгд', () => expect(ids({})).toEqual([1, 2, 3, 4]));
  it('true = NULL, false = NULL биш', () => {
    expect(ids({ no_room: true })).toEqual([2, 3]);
    expect(ids({ no_room: false })).toEqual([1, 4]);
    expect(ids({ no_id: true })).toEqual([2, 4]);
    expect(ids({ no_shift: true })).toEqual([3, 4]);
    expect(ids({ no_shift: false })).toEqual([1, 2]);
  });
  it('хоорондоо AND, room_no-той хамт', () => {
    expect(ids({ no_id: true, no_shift: true })).toEqual([4]);
    expect(ids({ no_room: true, no_id: false })).toEqual([3]);
    expect(ids({ room_no: '802', no_id: true })).toEqual([4]);
    expect(ids({ room_no: '801', no_room: true })).toEqual([]);
  });
});
