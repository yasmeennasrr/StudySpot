import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url));
export async function resolve(spec, ctx, next) {
  if (spec === '@nestjs/common') return next(pathToFileURL(path.join(here, 'stubs/nest-common.mjs')).href, ctx);
  if (spec.endsWith('/search/venue-search.service')) return next(pathToFileURL(path.join(here, 'stubs/venue-search.service.ts')).href, ctx);
  if ((spec.startsWith('.') || spec.startsWith('/')) && ctx.parentURL?.startsWith('file:')) {
    const base = path.resolve(path.dirname(fileURLToPath(ctx.parentURL)), spec);
    for (const c of [base, base + '.ts', path.join(base, 'index.ts')]) {
      if (existsSync(c) && statSync(c).isFile()) return next(pathToFileURL(c).href, ctx);
    }
  }
  return next(spec, ctx);
}
