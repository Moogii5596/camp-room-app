// API бүртгэл: модуль бүр өөрийн `routes`-ийг экспортлоно (зам = src/domain/types/api.ts ApiRoutes).
import { Router } from './router';
import { routes as rooms } from './rooms';
import { routes as employees } from './employees';
import { routes as stays } from './stays';
import { routes as imports } from './imports';
import { routes as shiftchange } from './shiftchange';
import { routes as history } from './history';
import { routes as settings } from './settings';
import { routes as reports } from './reports';
import { routes as sync } from './sync';

export const router = new Router().add([
  ...rooms,
  ...employees,
  ...stays,
  ...imports,
  ...shiftchange,
  ...history,
  ...settings,
  ...reports,
  ...sync,
]);
