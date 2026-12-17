export const norm=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const escapeRe=(s:string)=>s.replace(/[.*+?^\u0024{}|[\]\\]/g,'\\$&');
export function containsTerm(text:string,term:string){const t=norm(term);if(!t)return false;return new RegExp(`(^|[^a-z0-9])${escapeRe(t)}([^a-z0-9]|$)`).test(norm(text));}
export function matchesAutomation(text:string,keywords:string[],ignore:string[]){if(ignore.some(w=>containsTerm(text,w)))return false;return keywords.some(k=>containsTerm(text,k));}
export const parseList=(s:string)=>s.split(/[,,\n;]/).map(x=>x.trim()).filter(Boolean);