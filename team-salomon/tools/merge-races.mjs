#!/usr/bin/env node
/**
 * 새로 수집한 대회 목록을 races.json 에 합칩니다.
 *   node tools/merge-races.mjs site/data/races.json new-races.json
 *
 * - 대회명(공백·대소문자 무시) + 일자 가 같으면 같은 대회로 보고 하나로 합칩니다.
 * - 새 정보가 우선하되, 빈 값은 기존 값을 유지합니다.
 * - 지난 대회(종료일 기준 30일 경과)는 정리합니다.
 * - 필수값(대회명, 일자, 국내/해외, 트레일/로드)이 없으면 건너뛰고 알려 줍니다.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [, , basePath, incomingPath] = process.argv;
if (!basePath || !incomingPath) {
  console.error('사용법: node tools/merge-races.mjs <races.json> <new-races.json>');
  process.exit(1);
}

const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // KST
const cutoff = new Date(Date.now() + 9 * 3600e3 - 30 * 86400e3).toISOString().slice(0, 10);
const key = (r) => `${String(r.name).replace(/\s+/g, '').toLowerCase()}|${r.date}`;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

const base = JSON.parse(readFileSync(basePath, 'utf8'));
const incomingRaw = JSON.parse(readFileSync(incomingPath, 'utf8'));
const incoming = Array.isArray(incomingRaw) ? incomingRaw : incomingRaw.races || [];

const map = new Map();
for (const r of base.races || []) map.set(key(r), r);

let added = 0, updated = 0, skipped = 0;
for (const r of incoming) {
  if (!r.name || !isDate(r.date) || !['domestic', 'overseas'].includes(r.region) || !['trail', 'road'].includes(r.type)) {
    console.warn('건너뜀(필수값 누락):', r.name || '(이름 없음)', r.date || '');
    skipped++; continue;
  }
  const k = key(r);
  const prev = map.get(k);
  const merged = { ...(prev || {}) };
  for (const [f, v] of Object.entries(r)) {
    const empty = v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
    if (!empty) merged[f] = v;
  }
  merged.id = prev?.id || r.id || k.replace(/[^a-z0-9가-힣|]/g, '').replace('|', '-');
  merged.status = r.status === '확정' && r.url ? '확정' : (r.status || prev?.status || '미확정');
  merged.updatedAt = today;
  map.set(k, merged);
  prev ? updated++ : added++;
}

const races = [...map.values()]
  .filter((r) => (r.endDate || r.date) >= cutoff)
  .sort((a, b) => a.date.localeCompare(b.date));

writeFileSync(basePath, JSON.stringify({ ...base, lastUpdated: today, races }, null, 2) + '\n');
console.log(`완료: 추가 ${added} · 갱신 ${updated} · 건너뜀 ${skipped} · 전체 ${races.length}건 (lastUpdated ${today})`);
