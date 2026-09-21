/* global chrome */
// Pure Markdown → HTML parsing. No DOM, no `chrome`, no `document` — every
// function here is a plain string transform, which is what makes it possible
// to `require()` this file directly from Node for the test suite (see
// test/parser.test.js) while it's ALSO loaded as a plain <script src> in the
// extension (see manifest.json's content_scripts order: this file loads
// first so its top-level function declarations become part of the shared
// isolated-world global scope that diagram-math.js / editor.js / content.js
// call into).
'use strict';

// ── Utilities ────────────────────────────────────────────────────────────────

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function slugify(s) {
  return s.replace(/<[^>]+>/g, '').toLowerCase()
    .replace(/[^\w\s-]/g, '').trim().replace(/[\s]+/g, '-');
}

// ── Syntax Highlighting ──────────────────────────────────────────────────────

const LANG_ALIASES = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript',
  py: 'python', py3: 'python',
  sh: 'bash', shell: 'bash', zsh: 'bash',
  rb: 'ruby', yml: 'yaml', md: 'markdown',
  rest: 'http', graphql: 'http'
};

const KEYWORDS = {
  javascript: 'async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new null of return static super switch this throw true false try typeof undefined var void while with yield',
  typescript: 'abstract any async await break case catch class const continue declare default delete do else enum export extends finally for from function if implements import in instanceof interface keyof let namespace new null of override package private protected public readonly return static super switch this throw true false try type typeof undefined var void while with yield',
  python: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield',
  java: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new null package private protected public return short static strictfp super switch synchronized this throw throws transient true false try var void volatile while',
  go: 'break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var',
  rust: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type union unsafe use where while',
  csharp: 'abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while',
  php: 'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends false final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface list match namespace new null or print private protected public readonly require require_once return static switch throw trait true try use var while xor yield',
  ruby: 'alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield',
  swift: 'Any as associatedtype associativity break case catch class continue convenience deinit default defer do dynamic else enum extension false fallthrough fileprivate final for func get guard if import in infix init inout internal is lazy left let mutating nil none nonmutating open operator optional override postfix precedence prefix private protocol public repeat required rethrows return right self Self set static struct subscript super switch throw throws true try type typealias unowned var weak where while',
  kotlin: 'abstract actual as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external false field file finally for fun get if in infix init inline inner interface internal is it lateinit noinline null object open operator out override package param private protected public receiver reified return sealed set setparam super suspend tailrec this throw true try typealias typeof val var vararg when where while',
  sql: 'ADD ALL ALTER AND AS ASC BETWEEN BY CASE COLUMN CONSTRAINT CREATE CROSS DATABASE DEFAULT DELETE DESC DISTINCT DROP ELSE END EXISTS EXPLAIN FALSE FOREIGN FROM FULL GROUP HAVING IF IN INDEX INNER INSERT INTO IS JOIN KEY LEFT LIKE LIMIT NOT NULL ON OR ORDER OUTER PRIMARY RIGHT SELECT SET TABLE THEN TRUE TRUNCATE UNION UNIQUE UPDATE VALUES VIEW WHERE WITH',
  bash: 'case do done elif else esac fi for function if in select then time until while',
  css: '',
  html: '',
  json: '',
  xml: '',
  yaml: '',
  markdown: '',
  http: ''
};

function highlight(code, lang) {
  const normalized = LANG_ALIASES[lang] || lang;
  if (!(normalized in KEYWORDS)) {
    return code;
  }

  let result = code;
  const placeholder = [];

  const addSpan = (cls, text) => `<span class="sh-${cls}">${text}</span>`;

  // Strings — matched before entity protection below, because the code
  // passed in has already been through esc() (called by parseMarkdown before
  // highlight()), so a literal `"` or `'` delimiter has already become the
  // entity &quot; / &#39; by this point. Recognize those entity forms as
  // string delimiters too, alongside the still-literal backtick.
  result = result.replace(
    /`(?:\\[\s\S]|(?!`)[^\\])*`|&quot;(?:\\&quot;|(?!&quot;)[\s\S])*&quot;|&#39;(?:\\&#39;|(?!&#39;)[\s\S])*&#39;/g,
    m => addSpan('str', m)
  );

  // Protect remaining HTML entities (outside of matched strings) so later
  // regexes (comments, keywords, tags) don't misinterpret their punctuation.
  result = result.replace(/(&(?:[a-z]+|#\d+);)/g, (m) => {
    placeholder.push(m);
    return `\x00P${placeholder.length - 1}\x00`;
  });

  // Comments
  if (['javascript','typescript','java','go','rust','csharp','swift','kotlin','php','css'].includes(normalized)) {
    result = result.replace(/\/\/[^\n]*/g, m => addSpan('cmt', m));
    result = result.replace(/\/\*[\s\S]*?\*\//g, m => addSpan('cmt', m));
  }
  if (['python','ruby','bash','yaml'].includes(normalized)) {
    result = result.replace(/(^|\n)([ \t]*)#[^\n]*/g, (m, nl, indent, text) =>
      nl + indent + addSpan('cmt', '#' + m.slice(nl.length + indent.length + 1)));
  }
  if (['html','xml'].includes(normalized)) {
    result = result.replace(/&lt;!--[\s\S]*?--&gt;/g, m => addSpan('cmt', m));
  }
  if (normalized === 'sql') {
    result = result.replace(/--[^\n]*/g, m => addSpan('cmt', m));
  }

  // Numbers
  result = result.replace(/\b(0x[\da-fA-F]+|\d+\.?\d*(?:[eE][+-]?\d+)?[fFdDlL]?)\b/g, m => addSpan('num', m));

  // Keywords
  const kws = KEYWORDS[normalized];
  if (kws) {
    const kwRe = new RegExp(`\\b(${kws.trim().split(/\s+/).join('|')})\\b`, 'g');
    result = result.replace(kwRe, m => addSpan('kw', m));
  }

  // HTML/XML tags & attributes
  if (['html','xml'].includes(normalized)) {
    result = result.replace(/(&lt;\/?)([\w.-]+)/g, (_, lt, tag) => lt + addSpan('tag', tag));
    result = result.replace(/\s([\w:-]+)(=)/g, (_, attr, eq) => ' ' + addSpan('attr', attr) + eq);
  }

  // CSS properties
  if (normalized === 'css') {
    result = result.replace(/([\w-]+)(\s*:)/g, (_, prop, colon) => addSpan('prop', prop) + colon);
    result = result.replace(/(#[\da-fA-F]{3,8})\b/g, m => addSpan('num', m));
  }

  // JSON
  if (normalized === 'json') {
    result = result.replace(/("(?:\\.|[^"\\])*")\s*:/g, (m, key) => addSpan('key', key) + ':');
    result = result.replace(/\b(true|false|null)\b/g, m => addSpan('kw', m));
  }

  // YAML keys
  if (normalized === 'yaml') {
    result = result.replace(/^([ \t]*)([\w-]+)(\s*:)/gm, (_, ind, key, col) => ind + addSpan('key', key) + col);
  }

  // HTTP blocks
  if (normalized === 'http') {
    const METHOD_CLASS = { GET:'get', POST:'post', PUT:'put', DELETE:'delete', PATCH:'patch', HEAD:'head', OPTIONS:'options', TRACE:'options', CONNECT:'options' };
    result = result.replace(/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|TRACE|CONNECT)\b/gm,
      m => addSpan('http-' + METHOD_CLASS[m], m));
    result = result.replace(/\b(HTTP\/[\d.]+)/g, m => addSpan('kw', m));
    result = result.replace(/\b([1-5]\d{2})\b/g, m => addSpan('num', m));
    result = result.replace(/^([\w-]+)(\s*:)/gm, (_, name, colon) => addSpan('key', name) + colon);
    return result;
  }

  // Function calls
  result = result.replace(/\b([\w$]+)(\s*\()/g, (_, fn, paren) => addSpan('fn', fn) + paren);

  // Restore placeholders
  result = result.replace(/\x00P(\d+)\x00/g, (_, i) => placeholder[+i]);

  return result;
}

// ── Emoji Support ─────────────────────────────────────────────────────────────

const EMOJI_MAP = {
  // Common GitHub-style emojis
  smile: '😊', laugh: '😂', cry: '😢', heart: '❤️', thumbsup: '👍', thumbsdown: '👎',
  rocket: '🚀', star: '⭐', fire: '🔥', poop: '💩', eyes: '👀', ok_hand: '👌',
  check_mark: '✅', x: '❌', warning: '⚠️', question: '❓', info: 'ℹ️', heavy_check_mark: '✔️',
  plus: '➕', minus: '➖', heavy_plus_sign: '🔼', heavy_minus_sign: '🔽',
  100: '💯', coffee: '☕', pizza: '🍕', beer: '🍺', clink: '🥂',
  cat: '🐱', dog: '🐶', mouse: '🐭', hamster: '🐹', rabbit: '🐰',
  wolf: '🐺', frog: '🐸', monkey: '🐒', gorilla: '🦍', pig: '🐷',
  pig2: '🐖', boar: '🐗', bear: '🐻', panda_face: '🐼', koala: '🐨',
  tiger: '🐯', lion: '🦁', cow: '🐮', ox: '🐂', water_buffalo: '🐃',
  chicken: '🐔', rooster: '🐓', bird: '🐦', baby_chick: '🐤', hatching_chick: '🐣',
  penguin: '🐧', snake: '🐍', turtle: '🐢', lizard: '🦎', crocodile: '🐊',
  whale: '🐳', dolphin: '🐬', fish: '🐟', octopus: '🐙', shell: '🐚',
  bug: '🐛', ant: '🐜', bee: '🐝', beetle: '🪲',
  rose: '🌹', wilted_rose: '🥀', hibiscus: '🌺', cherry_blossom: '🌸', sunflower: '🌻',
  tulip: '🌷', seedling: '🌱', evergreen_tree: '🌲', deciduous_tree: '🌳', palm_tree: '🌴',
  cactus: '🌵', ear_of_rice: '🌾', herb: '🌿', shamrock: '☘️', four_leaf_clover: '🍀',
  maple_leaf: '🍁', fallen_leaf: '🍂', leaves: '🍃',
  sun_with_face: '🌞', full_moon: '🌝', new_moon: '🌚', earth_americas: '🌎', earth_africa: '🌍',
  earth_asia: '🌏', volcano: '🌋', milky_way: '🌌', moon: '🌙', cloud: '☁️',
  snowflake: '❄️', snowman: '⛄', zap: '⚡', lightning: '🌩️', rainbow: '🌈',
  tornado: '🌪️', wave: '🌊', ocean: '🌊', droplet: '💧', sweat_drops: '💦',
  apple: '🍎', green_apple: '🍏', tangerine: '🍊', lemon: '🍋', banana: '🍌',
  watermelon: '🍉', grapes: '🍇', melon: '🍈', cherry: '🍒', peach: '🍑',
  pineapple: '🍍', kiwi: '🥝', avocado: '🥑', tomato: '🍅', eggplant: '🍆',
  carrot: '🥕', corn: '🌽', hot_pepper: '🌶️', potato: '🥔', sweet_potato: '🍠',
  bread: '🍞', cheese: '🧀', egg: '🥚', cooking: '🍳', bacon: '🥓',
  burger: '🍔', fries: '🍟', pizza: '🍕', hot_dog: '🌭', taco: '🌮',
  sandwich: '🥪', stuffed_flatbread: '🥙', salad: '🥗', shallow_pan_of_food: '🥘',
  ramen: '🍜', spaghetti: '🍝', meat_on_bone: '🍖', chicken_leg: '🍗', cut_of_meat: '🥩',
  house: '🏠', house_with_garden: '🏡', office: '🏢', post_office: '🏣', hospital: '🏥',
  bank: '🏦', hotel: '🏨', love_hotel: '🏩', convenience_store: '🏪', school: '🏫',
  department_store: '🏬', supermarket: '🏭', convenience_store: '🏪', factory: '🏭',
  japanese_castle: '🏯', european_castle: '🏰', wedding: '💒', tokyo_tower: '🗼',
  statue_of_liberty: '🗽', map: '🗺️', beach: '🏖️', desert: '🏜️', island: '🏝️',
  computer: '💻', desktop_computer: '🖥️', phone: '📱', telephone: '☎️', fax: '📠',
  camera: '📷', video_camera: '📹', television: '📺', radio: '📻', movie_camera: '🎥',
  book: '📚', books: '📖', notebook: '📓', ledger: '📒', page_facing_up: '📄',
  scroll: '📜', memo: '📝', pencil: '✏️', pen: '🖊️', crayon: '🖍️',
  briefcase: '💼', file_folder: '📁', open_file_folder: '📂', card_index: '📇',
  calendar: '📆', date: '📅', alarm_clock: '⏰', hourglass: '⌛', watch: '⌚',
  clock: '🕐', stopwatch: '⏱️', timer: '⏲️',
  musical_note: '🎵', notes: '🎶', headphone: '🎧', guitar: '🎸', saxophone: '🎷',
  trumpet: '🎺', violin: '🎻', musical_keyboard: '🎹',
  car: '🚗', taxi: '🚕', bus: '🚌', trolleybus: '🚎', race_car: '🏎️',
  police_car: '🚓', ambulance: '🚑', fire_engine: '🚒', truck: '🚚', airplane: '✈️',
  rocket: '🚀', helicopter: '🚁', steam_locomotive: '🚂', train: '🚆', tram: '🚊',
  bike: '🚲', motorcycle: '🏍️', scooter: '🛵', walking: '🚶', running: '🏃',
  dancer: '💃', man_dancing: '🕺', levitate: '🕴️', brain: '🧠', heart: '❤️',
  lungs: '🫁', anatomical_heart: '🫀', bone: '🦴', eye: '👁️', eyes: '👀',
  ear: '👂', nose: '👃', mouth: '👄', tongue: '👅', tooth: '🦷',
  handshake: '🤝', wave: '👋', thumbsup: '👍', thumbsdown: '👎', clap: '👏',
  raised_hands: '🙌', open_hands: '👐', pray: '🙏', writing_hand: '✍️', nail_care: '💅',
  lipstic: '💄', kiss: '💋', heart_eyes: '😍', sunglasses: '😎', stuck_out_tongue: '😛',
  zipper_mouth: '🤐', smirk: '😏', unamused: '😒', rolling_eyes: '🙄', flushed: '😳',
  scream: '😱', frightened: '😨', dizzy: '😵', rage: '😡', pouting: '😡',
  crying: '😢', sob: '😭', sleepy: '😪', sneezing: '🤧', mask: '😷',
  robot: '🤖', alien: '👽', ghost: '👻', skull: '💀', pile_of_poo: '💩',
  clown: '🤡', joy: '😂', rofl: '🤣', wink: '😉', innocent: '😇',
  smiling_imp: '👿', imp: '👿', japanese_goblin: '👺', japanese_ogre: '👹',
  snowman: '⛄', father_christmas: '🎅', mrs_claus: '🤶', superhero: '🦸', supervillain: '🦹',
  wizard: '🧙', witch: '🧙‍♀️', fairy: '🧚', vampire: '🧛', mermaid: '🧜‍♀️',
  elf: '🧝', genie: '🧞', zombie: '🧟', troll: '🧟',
  flag: '🏳️', flags: '🏁', checkered_flag: '🏁', triangular_flag_on_post: '🚩',
  rainbow_flag: '🏳️‍🌈', transgender_flag: '🏳️‍⚧️',
  key: '🔑', lock: '🔒', unlock: '🔓', lock_with_ink_pen: '🔏', closed_lock: '🔐',
  bell: '🔔', no_bell: '🔕', bookmark: '🔖', link: '🔗', radio_button: '🔘',
  back: '🔙', end: '🔚', on: '🔛', soon: '🔜', top: '🔝',
  gears: '⚙️', wrench: '🔧', hammer: '🔨', pick: '⛏️', hammer_and_wrench: '🛠️',
  dagger: '🗡️', crossed_swords: '⚔️', shield: '🛡️', nut_and_bolt: '🔩',
  atom: '⚛️', biohazard: '☣️', radioactive: '☢️', warning: '⚠️',
  male_sign: '♂️', female_sign: '♀️', staff_of_aesculapius: '⚕️',
  plus: '➕', minus: '➖', divide: '➗', multiplication: '✖️',
  infinity: '♾️', equals: '＝', not_equal: '≠', less_than: '＜', greater_than: '＞',
  degree: '°', ascending: '🔼', descending: '🔽',
  one: '1️⃣', two: '2️⃣', three: '3️⃣', four: '4️⃣', five: '5️⃣',
  six: '6️⃣', seven: '7️⃣', eight: '8️⃣', nine: '9️⃣', zero: '0️⃣',
  first: '1️⃣', second: '2️⃣', third: '3️⃣', fourth: '4️⃣', fifth: '5️⃣',
  sixth: '6️⃣', seventh: '7️⃣', eighth: '8️⃣', ninth: '9️⃣', tenth: '🔟',
  a: '🅰️', b: '🅱️', ab: '🆎', o2: '🅾️', sos: '🆘',
  id: '🆔', clipboard: '📋', pushpin: '📌', round_pushpin: '📍',
  pencil2: '✏️', black_nib: '✒️', heavy_check_mark: '✔️', heavy_multiplication_x: '✖️',
  x: '❌', heavy_plus_sign: '➕', heavy_minus_sign: '➖', heavy_division_sign: '➗',
  asterisk: '*️⃣', hash: '#️⃣', exclamation: '❗', question: '❓', bangbang: '‼️',
  interrobang: '⁉️', low_brightness: '🔅', high_brightness: '🔆', part_alternation_mark: '〽️'
};

function parseEmojis(text) {
  return text.replace(/:([a-z0-9_+-]+):/gi, (_, name) => {
    const emoji = EMOJI_MAP[name.toLowerCase()];
    return emoji ? emoji : `:${name}:`;
  });
}

// ── Math (KaTeX placeholders) ────────────────────────────────────────────────
// Only builds the placeholder markup here — actual rendering needs the
// `katex` global, which only exists in the page's main world (see
// diagram-math.js's ensureKatex/renderMathBlocks).

function parseMath(text) {
  // Single pass: try block math ($$...$$) before inline ($...$) at each position
  // so the placeholder's own literal "$$...$$" fallback text can't be re-matched
  // by a second, separate replace() pass over the already-substituted string.
  return text.replace(/\$\$([^\$]+)\$\$|\$([^\$\n]+)\$/g, (_, blockTex, inlineTex) => {
    if (blockTex !== undefined) {
      const clean = blockTex.trim();
      return `<div class="math-pending" data-tex="${esc(clean)}" data-display="true">${esc('$$' + clean + '$$')}</div>`;
    }
    const clean = inlineTex.trim();
    return `<span class="math-pending" data-tex="${esc(clean)}" data-display="false">${esc('$' + clean + '$')}</span>`;
  });
}

// ── Inline Markdown Parser ───────────────────────────────────────────────────

function parseInline(text) {
  // Math parsing (before other processing to avoid conflicts). parseMath's
  // output embeds the raw tex source (e.g. an exponent's "^") both in the
  // data-tex attribute and in the visible fallback text, so it must be
  // shielded behind an opaque token until every other regex below (bold,
  // italic, sup/sub, etc.) has run — otherwise a lone "^" inside the tex can
  // pair up with the one in the fallback text and get reinterpreted as a
  // <sup> spanning across the placeholder's own HTML tags.
  const mathTokens = [];
  text = parseMath(text).replace(/<(div|span) class="math-pending"[^>]*>[\s\S]*?<\/\1>/g, m => {
    const id = mathTokens.length;
    mathTokens.push(m);
    return `\x00MX${id}\x00`;
  });

  // Emoji parsing
  text = parseEmojis(text);

  // Images before links
  text = text.replace(/!\[([^\]]*)\]\(([^)\s"]+)(?:\s+"([^"]*)")?\)/g, (_, alt, src, title) =>
    `<div class="img-wrap"><img src="${src}" alt="${esc(alt)}"${title ? ` title="${esc(title)}"` : ''} loading="lazy"><button class="img-download-btn" title="Download image" data-src="${esc(src)}" data-alt="${esc(alt)}"><svg width="16" height="16" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>${title ? `<div class="img-caption">${esc(title)}</div>` : ''}</div>`
  );

  // Links
  text = text.replace(/\[([^\]]+)\]\(([^)\s"]+)(?:\s+"([^"]*)")?\)/g, (_, label, href, title) => {
    const ext = /^https?:\/\//.test(href);
    return `<a href="${href}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`;
  });

  // Bold + Italic
  text = text.replace(/(\*\*\*|___)(.+?)\1/g, (_, __, t) => `<strong><em>${t}</em></strong>`);
  text = text.replace(/(\*\*|__)(.+?)\1/g, (_, __, t) => `<strong>${t}</strong>`);
  text = text.replace(/\*([^*\n]+?)\*/g, (_, t) => `<em>${t}</em>`);
  text = text.replace(/_([^_\n]+?)_/g, (_, t) => `<em>${t}</em>`);

  // Strikethrough, mark, sup, sub
  text = text.replace(/~~(.+?)~~/g, '<del>$1</del>');
  text = text.replace(/==(.+?)==/g, '<mark>$1</mark>');
  text = text.replace(/\^(.+?)\^/g, '<sup>$1</sup>');

  // Auto-links (bare URLs not inside href="...")
  text = text.replace(/(?<![="'>])(https?:\/\/[^\s<>")\]]+)/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');

  // Hard line break
  text = text.replace(/  \n|\\n/g, '<br>').replace(/\n/g, ' ');

  // Restore shielded math placeholders last.
  text = text.replace(/\x00MX(\d+)\x00/g, (_, i) => mathTokens[+i]);

  return text;
}

// ── List Parser ──────────────────────────────────────────────────────────────

function parseList(lines, start) {
  const baseIndent = lines[start].match(/^(\s*)/)[1].length;
  const isOrdered = /^\s*\d+\./.test(lines[start]);
  const tag = isOrdered ? 'ol' : 'ul';
  const items = [];
  let i = start;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const indent = line.match(/^(\s*)/)[1].length;
    if (indent < baseIndent) break;

    const isUL = /^\s*[-*+]\s/.test(line);
    const isOL = /^\s*\d+\.\s/.test(line);
    if (indent === baseIndent && (isUL || isOL)) {
      let content = line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '');
      i++;

      // Continuation lines (same indent, not a new item)
      while (i < lines.length && lines[i].trim() &&
        lines[i].match(/^(\s*)/)[1].length > baseIndent &&
        !/^\s*[-*+]\s/.test(lines[i]) && !/^\s*\d+\.\s/.test(lines[i])) {
        content += ' ' + lines[i].trim();
        i++;
      }

      // Nested list
      let nested = '';
      if (i < lines.length && lines[i].trim() &&
        lines[i].match(/^(\s*)/)[1].length > baseIndent) {
        const res = parseList(lines, i);
        nested = res.html;
        i = res.next;
      }

      // Task list checkbox
      const cbMatch = content.match(/^\[([ xX])\]\s+([\s\S]+)/);
      if (cbMatch) {
        const checked = cbMatch[1].toLowerCase() === 'x' ? ' checked' : '';
        items.push(`<li class="task-item"><label><input type="checkbox" disabled${checked}> ${parseInline(cbMatch[2])}</label>${nested}</li>`);
      } else {
        items.push(`<li>${parseInline(content)}${nested}</li>`);
      }
    } else {
      break;
    }
  }

  return { html: `<${tag}>${items.join('')}</${tag}>`, next: i };
}

// ── Table Parser ─────────────────────────────────────────────────────────────

function parseTable(lines) {
  if (lines.length < 2) return `<p>${parseInline(lines.join(' '))}</p>`;

  const splitRow = l => l.split('|').slice(1, -1).map(c => c.trim());
  const headers = splitRow(lines[0]);
  const aligns = splitRow(lines[1]).map(c =>
    c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'
  );

  const th = headers.map((h, i) =>
    `<th style="text-align:${aligns[i] || 'left'}">${parseInline(h)}</th>`
  ).join('');

  const tbody = lines.slice(2).map(line => {
    const cells = splitRow(line);
    return '<tr>' + cells.map((c, i) =>
      `<td style="text-align:${aligns[i] || 'left'}">${parseInline(c)}</td>`
    ).join('') + '</tr>';
  }).join('');

  return `<div class="tbl-wrap"><table><thead><tr>${th}</tr></thead><tbody>${tbody}</tbody></table></div>`;
}

// ── Block Parser ─────────────────────────────────────────────────────────────

function parseBlocks(src, idMap = new Map()) {
  src = src.replace(/\r\n|\r/g, '\n');
  const lines = src.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();
    const trimmed = line.trim();

    // Empty line
    if (!trimmed) { i++; continue; }

    // Code block placeholder (injected by parseMarkdown)
    if (/^\x00CB\d+\x00$/.test(trimmed)) {
      out.push(trimmed);
      i++;
      continue;
    }

    // Display math block placeholder (injected by parseMarkdown) — a
    // block-level element in its own right, so (unlike a $$..$$ that's
    // still inline within a paragraph) it must never be swept into
    // paragraph-gathering below.
    if (/^\x00MB\d+\x00$/.test(trimmed)) {
      out.push(trimmed);
      i++;
      continue;
    }

    // Fenced code block (shouldn't appear here, but safe guard)
    if (/^`{3,}/.test(trimmed)) { i++; continue; }

    // ATX heading
    const hm = line.match(/^(#{1,6})\s+(.*?)\s*(?:\s+#+)?\s*$/);
    if (hm) {
      const lvl = hm[1].length;
      const content = parseInline(hm[2]);
      const base = slugify(hm[2]);
      const n = idMap.get(base) || 0;
      idMap.set(base, n + 1);
      const id = n === 0 ? base : `${base}-${n}`;
      out.push(`<h${lvl} id="${id}">${content}</h${lvl}>`);
      i++;
      continue;
    }

    // Setext headings (=== or --- on next line)
    if (i + 1 < lines.length && trimmed) {
      const nxt = lines[i + 1].trim();
      if (/^=+$/.test(nxt)) {
        const base = slugify(trimmed);
        const n = idMap.get(base) || 0;
        idMap.set(base, n + 1);
        out.push(`<h1 id="${n === 0 ? base : `${base}-${n}`}">${parseInline(trimmed)}</h1>`);
        i += 2; continue;
      }
      if (/^-+$/.test(nxt) && !/^[-*+]\s/.test(trimmed)) {
        const base = slugify(trimmed);
        const n = idMap.get(base) || 0;
        idMap.set(base, n + 1);
        out.push(`<h2 id="${n === 0 ? base : `${base}-${n}`}">${parseInline(trimmed)}</h2>`);
        i += 2; continue;
      }
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}\s*$/.test(trimmed)) {
      out.push('<hr>');
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const bqLines = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        bqLines.push(lines[i].replace(/^\s*>[ \t]?/, ''));
        i++;
      }
      out.push(`<blockquote>${parseBlocks(bqLines.join('\n'), idMap)}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s/.test(line)) {
      const res = parseList(lines, i);
      out.push(res.html);
      i = res.next;
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s/.test(line)) {
      const res = parseList(lines, i);
      out.push(res.html);
      i = res.next;
      continue;
    }

    // Table (current line has | and next line is a separator row)
    if (trimmed.includes('|') && i + 1 < lines.length && /^[\s|:+-]+$/.test(lines[i + 1])) {
      const tblLines = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        tblLines.push(lines[i]);
        i++;
      }
      out.push(parseTable(tblLines));
      continue;
    }

    // Paragraph — gather until blank line or block-level element
    const paraLines = [];
    while (i < lines.length) {
      const l = lines[i];
      const t = l.trim();
      if (!t) break;
      if (/^\x00CB\d+\x00$/.test(t)) break;
      if (/^\x00MB\d+\x00$/.test(t)) break;
      if (/^#{1,6}\s/.test(l)) break;
      if (/^\s*[-*+]\s/.test(l)) break;
      if (/^\s*\d+\.\s/.test(l)) break;
      if (/^\s*>/.test(l)) break;
      if (/^([-*_])\1{2,}\s*$/.test(t)) break;
      paraLines.push(l);
      i++;
    }
    if (paraLines.length) {
      out.push(`<p>${parseInline(paraLines.join('\n'))}</p>`);
    }
  }

  return out.join('\n');
}

// ── Markdown Entry Point ─────────────────────────────────────────────────────

function parseMarkdown(src) {
  src = src.replace(/\r\n|\r/g, '\n');

  // Store for restoring later
  const inlineCodes = [];
  const codeBlocks = [];
  const mathBlocks = [];

  // 1. Extract fenced code blocks
  src = src.replace(/^(`{3,}|~{3,})([\w+#.-]*)[^\n]*\n([\s\S]*?)\n\1\s*$/gm,
    (_, fence, lang, code) => {
      const id = codeBlocks.length;
      codeBlocks.push({ lang: lang.trim().toLowerCase(), code });
      return `\x00CB${id}\x00`;
    }
  );

  // 1b. Extract display math written with $$ alone on its own line (the
  // conventional way to write a long or multi-line formula). Pulled out
  // here — before line-based block parsing runs — rather than left to
  // parseMath()/parseInline() inside a paragraph, for two reasons: a blank
  // line inside the formula (common in multi-equation blocks) would
  // otherwise split it into two unmatched, unrendered paragraph halves
  // (paragraph-gathering stops at the first blank line); and a <div>
  // (block math needs its own block-level box) can't legally nest inside
  // the <p> a paragraph would wrap it in — the browser silently splits the
  // paragraph there, so text meant to stay with the formula ends up in a
  // separate block from it. $$formula$$ on a single line is unaffected and
  // still goes through parseMath() as before.
  src = src.replace(/^\$\$[ \t]*\n([\s\S]*?)\n\$\$[ \t]*$/gm, (_, tex) => {
    const id = mathBlocks.length;
    mathBlocks.push(tex.trim());
    return `\x00MB${id}\x00`;
  });

  // 2. Extract inline code
  src = src.replace(/`([^`\n]+?)`/g, (_, code) => {
    const id = inlineCodes.length;
    inlineCodes.push(esc(code));
    return `\x00IC${id}\x00`;
  });

  // 3. Process blocks
  src = parseBlocks(src);

  // 4. Restore inline code
  src = src.replace(/\x00IC(\d+)\x00/g, (_, i) =>
    `<code class="ic">${inlineCodes[+i]}</code>`
  );

  // 5. Restore code blocks with highlighting
  src = src.replace(/\x00CB(\d+)\x00/g, (_, i) => {
    const { lang, code } = codeBlocks[+i];

    if (lang === 'mermaid') {
      return `<div class="mermaid-pending" data-diagram="${esc(code)}"><span class="diagram-loading">Loading diagram…</span></div>`;
    }

    const escaped = esc(code);
    const hlit = highlight(escaped, lang);
    const badge = lang ? `<span class="cb-lang">${esc(lang)}</span>` : '';
    return `<div class="cb-wrap">
  <div class="cb-bar">${badge}<button class="cb-copy">Copy</button></div>
  <pre><code class="language-${esc(lang)}">${hlit}</code></pre>
</div>`;
  });

  // 6. Restore display math blocks
  src = src.replace(/\x00MB(\d+)\x00/g, (_, i) => {
    const tex = mathBlocks[+i];
    return `<div class="math-pending" data-tex="${esc(tex)}" data-display="true">${esc('$$' + tex + '$$')}</div>`;
  });

  return src;
}

// ── Doc Title ────────────────────────────────────────────────────────────────

// `fallback` is the caller-supplied title to use when the doc has no H1 (e.g.
// the current filename) — kept as a parameter rather than reading `location`
// directly so this file stays DOM-free and testable under Node.
function getDocTitle(src, fallback) {
  const m = src.match(/^#\s+(.+)/m);
  return m ? m[1].replace(/[*_`]/g, '') : fallback;
}

// Expose for Node (tests); in the browser `module` is undefined and this is a
// no-op, leaving the functions above as plain isolated-world globals.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    esc, slugify, highlight, parseEmojis, parseMath,
    parseInline, parseList, parseTable, parseBlocks,
    parseMarkdown, getDocTitle,
  };
}
