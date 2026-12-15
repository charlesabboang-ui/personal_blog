#!/usr/bin/env node
// Checks posts.js exactly as index.html displays it.
//
//   npm install --no-save --no-package-lock katex@0.16.9
//   node tools/check-posts.cjs [posts.js]
//
// Exit code 0: every post displays correctly. 1: problems found (listed).
// 2: posts.js or KaTeX cannot be loaded.
// Runs automatically on GitHub for every push and pull request
// (.github/workflows/check-posts.yml), and the blog robot runs it before publishing.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let katex;
try {
  katex = require("katex");
} catch (e) {
  console.error("KaTeX is missing. Run: npm install --no-save --no-package-lock katex@0.16.9");
  process.exit(2);
}

const file = path.resolve(process.argv[2] || path.join(__dirname, "..", "posts.js"));
let COURSES, REFS, POSTS;
try {
  ({ COURSES, REFS, POSTS } = vm.runInNewContext(
    fs.readFileSync(file, "utf8") + "\n;({COURSES, REFS, POSTS})", {}, { filename: file }));
} catch (e) {
  console.error(`posts.js cannot be loaded (the whole site would be blank): ${e.message}`);
  process.exit(2);
}

const problems = [];
const report = (where, message) => problems.push(`${where}: ${message}`);

// The same patterns as index.html (cite, auto-render delimiters).
const CITE = /\[@([a-z0-9]+)(?:,\s*([^\]]+))?\]/g;
const MATH = /\$\$([\s\S]+?)\$\$|\$([^$]+)\$/g;
const ESCAPED_DOLLAR = "";
const ENGLISH_HEADINGS = new Set(["Setting", "Definitions", "Definition", "Theorem", "Proof",
  "Example", "Examples", "Exercises", "Exercise", "Remarks", "Remark", "Lemma", "Corollary",
  "Statement", "Consequences", "Step"]);
const AUTHOR_INTRO = /\b(this post is authored by|this post was written by|this article is authored by|this article was written by|ce billet est écrit par|ce billet a été écrit par|cet article est écrit par|cet article a été écrit par)\b/i;

// The site loads KaTeX from a CDN: the check must use the same version.
const indexFile = path.join(path.dirname(file), "index.html");
if (fs.existsSync(indexFile)) {
  const m = fs.readFileSync(indexFile, "utf8").match(/KaTeX\/(\d+\.\d+\.\d+)\/katex\.min\.js/);
  if (m && m[1] !== katex.version) {
    report("index.html", `the site uses KaTeX ${m[1]} but this check uses ${katex.version}; install katex@${m[1]}`);
  }
}

function validIsbn(isbn) {
  const s = isbn.replace(/[-\s]/g, "").toUpperCase();
  if (/^\d{9}[\dX]$/.test(s)) {
    const sum = [...s].reduce((acc, c, i) => acc + (c === "X" ? 10 : +c) * (10 - i), 0);
    return sum % 11 === 0;
  }
  if (/^\d{13}$/.test(s)) {
    const sum = [...s].reduce((acc, c, i) => acc + +c * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0;
  }
  return false;
}

function equationSignature(item) {
  return item.replace(/\\(?:text|mathrm)\{[^{}]*\}/g, "\\TEXT").replace(/\\[dt]frac/g, "\\frac").replace(/\s+/g, "");
}

let formulas = 0;
function checkItem(where, item, lang) {
  if (typeof item !== "string") { report(where, "is not a string"); return; }
  if (/[\x00-\x09\x0b-\x1f\x7f]/.test(item)) {
    report(where, "contains a control character (a LaTeX backslash written once in JSON, e.g. \\f or \\t)");
  }
  if (AUTHOR_INTRO.test(item)) report(where, "introduces the author or the post; remove that sentence");
  let text = item;
  if (text.startsWith("EQ:")) {
    text = text.slice(3);
    if (!/^\$\$[\s\S]+\$\$$/.test(text) || text.slice(2, -2).includes("$")) {
      report(where, "a displayed equation must be exactly EQ:$$ ... $$");
    }
  } else if (text.startsWith("H:")) {
    text = text.slice(2);
    const name = text.trim().split(/[\s(:]/)[0];
    if (lang === "fr" && ENGLISH_HEADINGS.has(name)) report(where, `English heading "${text.trim()}" in the French version`);
  }
  if (text.includes("EQ:")) report(where, '"EQ:" inside a paragraph is shown as text; give the equation its own item');

  const protectedText = text.replace(/\\\$/g, ESCAPED_DOLLAR);
  for (const m of protectedText.matchAll(MATH)) {
    formulas++;
    const tex = (m[1] ?? m[2]).replace(new RegExp(ESCAPED_DOLLAR, "g"), "\\$");
    try {
      katex.renderToString(tex, { displayMode: m[1] !== undefined, throwOnError: true });
    } catch (e) {
      report(where, `formula does not display: ${String(e.message).replace(/^KaTeX parse error: /, "").slice(0, 160)}`);
    }
  }
  const outside = protectedText.replace(MATH, " ");
  if (outside.includes("$")) report(where, "unbalanced $ sign");
  if (outside.includes("\\")) report(where, `LaTeX outside $...$ is shown as raw text: "${outside.match(/\\\S*/)[0].slice(0, 30)}"`);

  const cites = [...item.matchAll(CITE)];
  if ((item.match(/\[@/g) || []).length !== cites.length) report(where, "malformed citation; use [@key] or [@key, locator], one key per bracket");
  for (const c of cites) if (!refKeys.has(c[1])) report(where, `cites [@${c[1]}], which is not in REFS`);
}

// ---------------------------------------------------------------- arrays
for (const [name, value] of [["COURSES", COURSES], ["REFS", REFS], ["POSTS", POSTS]]) {
  if (!Array.isArray(value)) { console.error(`${name} must be an array`); process.exit(2); }
}

// ---------------------------------------------------------------- references
const refKeys = new Set();
REFS.forEach((r, i) => {
  const where = `REFS[${i}]${r && r.key ? ` (${r.key})` : ""}`;
  if (!r || typeof r.key !== "string" || !/^[a-z0-9]+$/.test(r.key)) report(where, "key must use only lowercase letters and digits");
  else if (refKeys.has(r.key)) report(where, `duplicate key "${r.key}"`);
  else refKeys.add(r.key);
  if (!r || typeof r.text !== "string" || !r.text.trim()) report(where, "text is missing");
  if (r && r.doi !== undefined && !/^10\.\d{4,9}\/\S+$/.test(r.doi)) report(where, `"${r.doi}" is not a DOI (expected 10.xxxx/...)`);
  if (r && r.isbn !== undefined && !validIsbn(String(r.isbn))) report(where, `ISBN ${r.isbn} has a wrong check digit`);
  if (r && r.url !== undefined && !/^https?:\/\/\S+$/.test(r.url)) report(where, "url must start with https://");
});

// ---------------------------------------------------------------- courses
const courseIds = new Set();
COURSES.forEach((c, i) => {
  const where = `COURSES[${i}]${c && c.id ? ` (${c.id})` : ""}`;
  if (!c || typeof c.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.id)) report(where, "id must be lowercase words joined by hyphens");
  else if (courseIds.has(c.id)) report(where, `duplicate course id "${c.id}"`);
  else courseIds.add(c.id);
  if (!c || !c.en || !c.en.title || !c.en.desc) report(where, "needs en.title and en.desc");
});

// ---------------------------------------------------------------- posts
const postIds = new Set();
POSTS.forEach((p, i) => {
  const id = p && typeof p.id === "string" ? p.id : `POSTS[${i}]`;
  if (!p || typeof p.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.id)) report(id, "id must be lowercase words joined by hyphens");
  else if (postIds.has(p.id)) report(id, "duplicate id: only the first post with this id can be opened");
  else postIds.add(p.id);
  if (!p) return;
  if (!["life", "maths"].includes(p.cat)) report(id, `cat must be "life" or "maths", not ${JSON.stringify(p.cat)}`);
  if (p.date !== undefined && !(/^\d{4}-\d{2}-\d{2}$/.test(p.date) && !isNaN(Date.parse(p.date)))) report(id, `date ${JSON.stringify(p.date)} is not YYYY-MM-DD`);
  if (p.course !== undefined) {
    if (!courseIds.has(p.course)) report(id, `course "${p.course}" is not in COURSES`);
    if (!Number.isInteger(p.order)) report(id, "a course lesson needs an integer order");
  }
  for (const key of p.refs || []) if (!refKeys.has(key)) report(id, `refs lists "${key}", which is not in REFS`);
  if (!p.en) { report(id, "the English version is missing"); return; }
  for (const lang of ["en", "fr"]) {
    const section = p[lang];
    if (!section) continue;
    if (typeof section.title !== "string" || !section.title.trim()) report(`${id} [${lang}]`, "title is missing");
    else checkItem(`${id} [${lang}] title`, section.title, lang);
    if (!Array.isArray(section.body) || !section.body.length) { report(`${id} [${lang}]`, "body must be a non-empty list"); continue; }
    section.body.forEach((item, k) => checkItem(`${id} [${lang}] item ${k}`, item, lang));
  }
  if (p.fr && Array.isArray(p.fr.body) && Array.isArray(p.en.body)) {
    const eq = lang => p[lang].body.filter(x => typeof x === "string" && x.startsWith("EQ:")).map(equationSignature);
    const heads = lang => p[lang].body.filter(x => typeof x === "string" && x.startsWith("H:")).length;
    const en = eq("en"), fr = eq("fr");
    if (en.length !== fr.length) report(id, `English has ${en.length} displayed equations, French has ${fr.length}`);
    else en.forEach((s, k) => { if (s !== fr[k]) report(id, `displayed equation ${k + 1} differs between English and French`); });
    if (heads("en") !== heads("fr")) report(id, `English has ${heads("en")} headings, French has ${heads("fr")}`);
  }
});

// ---------------------------------------------------------------- result
if (problems.length) {
  const github = process.env.GITHUB_ACTIONS === "true";
  for (const line of problems) console.log(github ? `::error file=posts.js::${line}` : `✗ ${line}`);
  console.log(`\n${problems.length} problem(s) in ${path.basename(file)}.`);
  process.exit(1);
}
console.log(`✓ ${POSTS.length} posts, ${COURSES.length} course(s), ${REFS.length} references, ${formulas} formulas: everything displays correctly.`);
