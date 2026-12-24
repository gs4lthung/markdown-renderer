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

// Raw text of the inline-code spans parseMarkdown() has tokenized, so a
// heading like "Use `npm test`" slugs to "use-npm-test" (as on GitHub, and as
// editor.js computes from the raw line) rather than "use-ic0".
let _inlineCodeRaw = [];

function slugify(s) {
  return s.replace(/\x00IC(\d+)\x00/g, (_, i) => _inlineCodeRaw[+i] || '')
    .replace(/\x00FR\d+\x00/g, '').replace(/<[^>]+>/g, '').toLowerCase()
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

  // Each span is stored behind an opaque \x00S<n>\x00 token so later passes
  // can't match inside markup an earlier pass generated (e.g. the keyword
  // `class` inside <span class="sh-str">). Tokens nest, so restore() loops.
  const spans = [];
  const addSpan = (cls, text) => {
    spans.push(`<span class="sh-${cls}">${text}</span>`);
    return `\x00S${spans.length - 1}\x00`;
  };
  const restore = r => {
    let prev;
    do {
      prev = r;
      r = r.replace(/\x00S(\d+)\x00/g, (_, i) => spans[+i])
           .replace(/\x00P(\d+)\x00/g, (_, i) => placeholder[+i]);
    } while (r !== prev);
    return r;
  };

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
    return restore(result);
  }

  // Function calls
  result = result.replace(/\b([\w$]+)(\s*\()/g, (_, fn, paren) => addSpan('fn', fn) + paren);

  return restore(result);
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

  // Generated link/image markup is shielded behind opaque tokens (like math
  // above) so the emphasis/sup/autolink regexes below can't rewrite text
  // inside a URL — e.g. the "_" pair in "wiki/Foo_(bar)_baz".
  const htmlTokens = [];
  const shield = h => `\x00HT${htmlTokens.push(h) - 1}\x00`;

  // Images before links
  text = text.replace(/!\[([^\]]*)\]\(((?:[^()\s"]|\([^()\s"]*\))+)(?:\s+"([^"]*)")?\)/g, (_, alt, src, title) => shield(
    `<div class="img-wrap"><img src="${esc(src)}" alt="${esc(alt)}"${title ? ` title="${esc(title)}"` : ''} loading="lazy"><button class="img-download-btn" title="Download image" aria-label="Download image" data-src="${esc(src)}" data-alt="${esc(alt)}"><svg width="16" height="16" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>${title ? `<div class="img-caption">${esc(title)}</div>` : ''}</div>`
  ));

  // Links
  text = text.replace(/\[([^\]]+)\]\(((?:[^()\s"]|\([^()\s"]*\))+)(?:\s+"([^"]*)")?\)/g, (_, label, href, title) => {
    const ext = /^https?:\/\//.test(href);
    return shield(`<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}>`) + label + '</a>';
  });

  // CommonMark angle-bracket autolinks: <https://…> and <mailto:…>
  text = text.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, (_, url) => {
    const label = url.replace(/^mailto:/i, '');
    const ext = /^https?:/i.test(url) ? ' target="_blank" rel="noopener noreferrer"' : '';
    return shield(`<a href="${esc(url)}"${ext}>${esc(label)}</a>`);
  });

  // Auto-links (bare URLs not already a link target or label). Done before
  // emphasis so underscores inside the URL survive.
  text = text.replace(/(?<![="'>\x00])(https?:\/\/[^\s<>")\]\x00]+)/g,
    url => shield(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`));

  // Bold + Italic
  text = text.replace(/(\*\*\*|___)(.+?)\1/g, (_, __, t) => `<strong><em>${t}</em></strong>`);
  text = text.replace(/(\*\*|__)(.+?)\1/g, (_, __, t) => `<strong>${t}</strong>`);
  text = text.replace(/\*([^*\n]+?)\*/g, (_, t) => `<em>${t}</em>`);
  text = text.replace(/_([^_\n]+?)_/g, (_, t) => `<em>${t}</em>`);

  // Strikethrough, mark, sup, sub
  text = text.replace(/~~(.+?)~~/g, '<del>$1</del>');
  text = text.replace(/==(.+?)==/g, '<mark>$1</mark>');
  text = text.replace(/\^(.+?)\^/g, '<sup>$1</sup>');

  // Hard line break
  text = text.replace(/  \n|\\n/g, '<br>').replace(/\n/g, ' ');

  // Restore shielded link/image markup, then math placeholders last.
  text = text.replace(/\x00HT(\d+)\x00/g, (_, i) => htmlTokens[+i]);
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
        items.push(`<li class="task-item"><label><input type="checkbox" class="task-cb" disabled${checked}> ${parseInline(cbMatch[2])}</label>${nested}</li>`);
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

const DD_LINE = /^:[ \t]+\S/;

// Octicon-style 16px glyphs for GitHub alerts (stroke-only so they inherit
// the alert's accent color via currentColor).
const ALERT_SVG = body => `<svg class="md-alert-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${body}</svg>`;
const ALERT_ICONS = {
  note: ALERT_SVG('<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'),
  tip: ALERT_SVG('<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>'),
  important: ALERT_SVG('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="12" y1="7" x2="12" y2="11"/><line x1="12" y1="14" x2="12.01" y2="14"/>'),
  warning: ALERT_SVG('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'),
  caution: ALERT_SVG('<polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>'),
};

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
      // GitHub alert: first line is exactly [!NOTE] / [!TIP] / … (text may
      // follow on the same line, Obsidian-style).
      const am = bqLines[0].match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(.*)$/i);
      if (am) {
        const kind = am[1].toLowerCase();
        const body = [am[2], ...bqLines.slice(1)].join('\n');
        out.push(`<div class="md-alert md-alert-${kind}"><p class="md-alert-title">${ALERT_ICONS[kind]}${kind[0].toUpperCase() + kind.slice(1)}</p>${parseBlocks(body, idMap)}</div>`);
        continue;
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

    // Definition list: a term line followed by one or more `: definition`
    // lines; further term/definition groups may follow after blank lines.
    if (i + 1 < lines.length && DD_LINE.test(lines[i + 1]) && !DD_LINE.test(line)) {
      const items = [];
      while (i < lines.length) {
        if (!lines[i].trim()) {
          let j = i;
          while (j < lines.length && !lines[j].trim()) j++;
          const continues = j < lines.length &&
            (DD_LINE.test(lines[j]) || (j + 1 < lines.length && DD_LINE.test(lines[j + 1])));
          if (!continues) break;
          i = j;
          continue;
        }
        if (DD_LINE.test(lines[i])) {
          items.push(`<dd>${parseInline(lines[i].replace(/^:[ \t]+/, ''))}</dd>`);
          i++;
        } else if (i + 1 < lines.length && DD_LINE.test(lines[i + 1])) {
          items.push(`<dt>${parseInline(lines[i].trim())}</dt>`);
          i++;
        } else {
          break;
        }
      }
      out.push(`<dl>${items.join('')}</dl>`);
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
      // Next line is a definition: this line starts a definition list.
      if (paraLines.length && i + 1 < lines.length && DD_LINE.test(lines[i + 1])) break;
      paraLines.push(l);
      i++;
    }
    if (paraLines.length) {
      out.push(`<p>${parseInline(paraLines.join('\n'))}</p>`);
    }
  }

  return out.join('\n');
}

// ── Front Matter ─────────────────────────────────────────────────────────────
// A leading `---` … `---` (or `...`) block whose first line looks like a YAML
// `key: value`. Without that check, a document that merely opens with a
// horizontal rule would lose its first section.

function extractFrontMatter(src) {
  const m = src.match(/^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/);
  if (!m) return { fields: null, rest: src };
  const firstLine = m[1].split('\n').find(l => l.trim() && !/^\s*#/.test(l)) || '';
  if (!/^[\w.-]+[ \t]*:/.test(firstLine)) return { fields: null, rest: src };

  const fields = [];
  for (const line of m[1].split('\n')) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const top = line.match(/^([\w.-]+)[ \t]*:[ \t]*(.*)$/);
    if (top) {
      fields.push({ key: top[1], value: top[2].trim(), items: [] });
    } else if (fields.length) {
      // Indented continuation: list item or nested mapping line.
      fields[fields.length - 1].items.push(line.trim().replace(/^-\s+/, ''));
    }
  }
  return { fields, rest: src.slice(m[0].length) };
}

function unquote(v) {
  return v.replace(/^(["'])([\s\S]*)\1$/, '$2');
}

function frontMatterValue(f) {
  let v = f.value;
  // Inline flow sequence: [a, b, c]
  const flow = v.match(/^\[(.*)\]$/);
  if (flow) v = flow[1].split(',').map(x => unquote(x.trim())).filter(Boolean).join(', ');
  else v = unquote(v);
  const parts = [v, ...f.items.map(unquote)].filter(Boolean);
  return parts.join(', ');
}

function renderFrontMatter(fields) {
  if (!fields || !fields.length) return '';
  const rows = fields.map(f =>
    `<tr><th>${esc(f.key)}</th><td>${esc(frontMatterValue(f))}</td></tr>`
  ).join('');
  return `<details class="md-frontmatter"><summary>Front matter</summary>` +
    `<div class="tbl-wrap"><table><tbody>${rows}</tbody></table></div></details>\n`;
}

// ── Footnotes ────────────────────────────────────────────────────────────────
// Definitions (`[^label]: text`, plus indented continuation lines) are pulled
// out before block parsing; references become \x00FR<n>\x00 tokens that are
// numbered in order of first appearance once the body HTML exists.

function extractFootnotes(src) {
  const defs = new Map();
  const kept = [];
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\[\^([^\]\s]+)\]:[ \t]?(.*)$/);
    if (!m) { kept.push(lines[i]); continue; }
    const parts = [m[2]];
    while (i + 1 < lines.length && /^(?: {2,}|\t)\S/.test(lines[i + 1])) {
      parts.push(lines[++i].trim());
    }
    if (!defs.has(m[1])) defs.set(m[1], parts.join('\n'));
  }
  if (!defs.size) return { src, labels: [], defs };

  const labels = [...defs.keys()];
  const body = kept.join('\n').replace(/\[\^([^\]\s]+)\](?!:)/g, (m, label) => {
    const idx = labels.indexOf(label);
    return idx === -1 ? m : `\x00FR${idx}\x00`;
  });
  return { src: body, labels, defs };
}

function renderFootnotes(html, labels, defs) {
  if (!labels.length) return html;
  const order = [];               // label indices by first appearance
  const refCount = new Map();     // label index -> references so far
  const slugOf = idx => slugify(labels[idx]) || String(idx + 1);

  html = html.replace(/\x00FR(\d+)\x00/g, (_, raw) => {
    const idx = +raw;
    if (!refCount.has(idx)) { order.push(idx); refCount.set(idx, 0); }
    const k = refCount.get(idx) + 1;
    refCount.set(idx, k);
    const n = order.indexOf(idx) + 1;
    const slug = slugOf(idx);
    const refId = k === 1 ? `fnref-${slug}` : `fnref-${slug}-${k}`;
    return `<sup class="fn-ref"><a href="#fn-${slug}" id="${refId}">${n}</a></sup>`;
  });
  if (!order.length) return html; // definitions with no references: omit, like GitHub

  const items = order.map(idx => {
    const slug = slugOf(idx);
    const backs = [];
    for (let k = 1; k <= refCount.get(idx); k++) {
      const refId = k === 1 ? `fnref-${slug}` : `fnref-${slug}-${k}`;
      backs.push(`<a href="#${refId}" class="fn-back" aria-label="Back to reference">↩${k > 1 ? `<sup>${k}</sup>` : ''}</a>`);
    }
    const text = parseInline(defs.get(labels[idx])).replace(/\x00FR\d+\x00/g, '');
    return `<li id="fn-${slug}">${text} ${backs.join(' ')}</li>`;
  }).join('');
  return `${html}\n<div class="footnotes"><hr><ol>${items}</ol></div>`;
}

// ── Code Block Markup ────────────────────────────────────────────────────────
// Also used to show a diagram's source when Mermaid rendering is turned off.
function codeBlockHtml(lang, code) {
  const hlit = highlight(esc(code), lang);
  const badge = lang ? `<span class="cb-lang">${esc(lang)}</span>` : '';
  return `<div class="cb-wrap">
  <div class="cb-bar">${badge}<button class="cb-copy">Copy</button></div>
  <pre><code class="language-${esc(lang)}">${hlit}</code></pre>
</div>`;
}

// ── Markdown Entry Point ─────────────────────────────────────────────────────

function parseMarkdown(src) {
  src = src.replace(/\r\n|\r/g, '\n');

  // 0. Front matter (rendered as a collapsible table above the body)
  const fm = extractFrontMatter(src);
  src = fm.rest;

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
  _inlineCodeRaw = [];
  src = src.replace(/`([^`\n]+?)`/g, (_, code) => {
    const id = inlineCodes.length;
    _inlineCodeRaw.push(code);
    inlineCodes.push(esc(code));
    return `\x00IC${id}\x00`;
  });

  // 2b. Pull out footnote definitions; references become tokens
  const fn = extractFootnotes(src);
  src = fn.src;

  // 3. Process blocks
  src = parseBlocks(src);

  // 3b. Number footnote references and append the footnotes list (before
  // inline-code restore, so code spans inside definitions are restored too)
  src = renderFootnotes(src, fn.labels, fn.defs);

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

    return codeBlockHtml(lang, code);
  });

  // 6. Restore display math blocks
  src = src.replace(/\x00MB(\d+)\x00/g, (_, i) => {
    const tex = mathBlocks[+i];
    return `<div class="math-pending" data-tex="${esc(tex)}" data-display="true">${esc('$$' + tex + '$$')}</div>`;
  });

  return sanitizeHtml(renderFrontMatter(fm.fields) + src);
}

// ── HTML Sanitizer ───────────────────────────────────────────────────────────
// Markdown files are untrusted input (often downloaded), and raw HTML in them
// passes through the parser verbatim. Everything parseMarkdown() returns is
// re-tokenized here against an allowlist: unknown tags are escaped to text,
// dangerous elements are dropped with their content, `on*` and unknown
// attributes are removed, and URL attributes are scheme-checked. String-based
// (no DOMParser) so it runs under Node for the tests.

const SAFE_TAGS = new Set([
  // Parser output
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'strong', 'em', 'del', 'mark',
  'sup', 'sub', 'br', 'hr', 'blockquote', 'ul', 'ol', 'li', 'label', 'input',
  'div', 'span', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'pre',
  'code', 'button', 'img',
  'svg', 'path', 'polyline', 'polygon', 'line', 'circle', 'rect', 'g',
  // Common inline HTML in READMEs
  'details', 'summary', 'kbd', 'b', 'i', 'u', 's', 'ins', 'small', 'abbr',
  'cite', 'q', 'var', 'samp', 'dl', 'dt', 'dd', 'figure', 'figcaption',
  'caption', 'colgroup', 'col', 'center', 'picture', 'wbr',
]);

// Removed together with everything between their open and close tags.
const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|noscript|template|noembed|noframes|xmp|textarea|title|frameset|select)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

const GLOBAL_ATTRS = new Set(['class', 'id', 'title', 'lang', 'dir', 'role', 'align']);
const TAG_ATTRS = {
  a: ['href', 'name', 'target', 'rel'],
  img: ['src', 'alt', 'width', 'height', 'loading'],
  input: ['type', 'checked', 'disabled'],
  button: ['type', 'data-src', 'data-alt'],
  td: ['colspan', 'rowspan', 'style'],
  th: ['colspan', 'rowspan', 'style'],
  col: ['span', 'width'],
  colgroup: ['span'],
  ol: ['start', 'reversed', 'type'],
  li: ['value'],
  details: ['open'],
  abbr: [],
  q: ['cite'],
  svg: ['width', 'height', 'viewbox', 'fill', 'stroke', 'stroke-width', 'aria-hidden', 'xmlns'],
  path: ['d', 'fill', 'stroke', 'stroke-width'],
  polyline: ['points', 'fill', 'stroke', 'stroke-width'],
  polygon: ['points', 'fill', 'stroke', 'stroke-width'],
  line: ['x1', 'y1', 'x2', 'y2', 'stroke', 'stroke-width'],
  circle: ['cx', 'cy', 'r', 'fill', 'stroke', 'stroke-width'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry', 'fill', 'stroke', 'stroke-width'],
  g: ['fill', 'stroke', 'stroke-width'],
};
const URL_ATTRS = new Set(['href', 'src', 'data-src', 'cite']);
const LINK_SCHEMES = new Set(['http', 'https', 'mailto', 'file']);
const IMG_SCHEMES = new Set(['http', 'https', 'file']);

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', tab: '\t', newline: '\n', nbsp: '\u00a0' };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, ent) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    const v = NAMED_ENTITIES[ent.toLowerCase()];
    return v !== undefined ? v : m;
  });
}

// Escape for a double-quoted attribute value without double-escaping
// entities that are already present (e.g. esc()'d data-tex / data-diagram).
function escAttr(v) {
  return v.replace(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);)/gi, '&amp;')
    .replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Returns true when a URL attribute value is safe to keep.
function isSafeUrl(raw, isImage) {
  // Browsers ignore control chars and whitespace inside the scheme
  // ("java\tscript:"), and entities are decoded before the URL is parsed.
  const url = decodeEntities(raw).replace(/[\u0000-\u0020\u007f-\u009f]/g, '');
  const m = url.match(/^([a-z][a-z0-9+.-]*):/i);
  if (!m) return true; // relative path, #anchor, ?query, //host
  const scheme = m[1].toLowerCase();
  if (isImage && scheme === 'data') return /^data:image\/(png|gif|jpe?g|webp|bmp|avif|svg\+xml)[;,]/i.test(url);
  return (isImage ? IMG_SCHEMES : LINK_SCHEMES).has(scheme);
}

const SAFE_STYLE = /^\s*text-align\s*:\s*(left|right|center|justify)\s*;?\s*$/i;
const ATTR_RE = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
// A complete tag, honouring quoted attribute values that may contain '>'.
const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|</g;

function sanitizeAttrs(tag, attrStr) {
  const allowed = TAG_ATTRS[tag] || [];
  const isImage = tag === 'img' || tag === 'button';
  const out = [];
  let hasBlankTarget = false;
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(attrStr))) {
    const name = m[1].toLowerCase();
    const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
    if (name.startsWith('on')) continue;
    const ok = GLOBAL_ATTRS.has(name) || allowed.includes(name) ||
      name.startsWith('aria-') ||
      (tag !== 'button' && /^data-(tex|display|diagram)$/.test(name));
    if (!ok) continue;
    if (value === undefined) { out.push(name); continue; }
    if (URL_ATTRS.has(name) && !isSafeUrl(value, isImage && name !== 'cite')) continue;
    if (name === 'style' && !SAFE_STYLE.test(decodeEntities(value))) continue;
    if (name === 'type' && tag === 'input' && value.toLowerCase() !== 'checkbox') return null;
    if (name === 'target') {
      if (value !== '_blank') continue;
      hasBlankTarget = true;
    }
    if (name === 'rel') continue; // re-added below when needed
    // SVG attribute names are case-sensitive in the serializer output.
    out.push(`${name === 'viewbox' ? 'viewBox' : name}="${escAttr(value)}"`);
  }
  if (tag === 'input' && !out.includes('disabled')) out.push('disabled');
  if (hasBlankTarget) out.push('rel="noopener noreferrer"');
  return out;
}

function sanitizeHtml(html) {
  html = html.replace(/<!--[\s\S]*?-->/g, '').replace(DROP_WITH_CONTENT, '');
  return html.replace(TAG_RE, (match, close, rawTag, attrStr, selfClose) => {
    if (rawTag === undefined) return '&lt;'; // stray '<' that isn't a full tag
    const tag = rawTag.toLowerCase();
    if (!SAFE_TAGS.has(tag)) return esc(match);
    if (close) return `</${tag}>`;
    const attrs = sanitizeAttrs(tag, attrStr || '');
    if (attrs === null) return esc(match);
    return `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}${selfClose ? ' /' : ''}>`;
  });
}

// ── Task Toggling ────────────────────────────────────────────────────────────
// Flips the `index`-th task checkbox (`- [ ]` ↔ `- [x]`) in the Markdown
// source, counting task items in the same document order the parser renders
// them (so it lines up with the n-th input.task-cb in the preview). Skips
// fenced code blocks and front matter. Returns the new source, or null when
// there is no such task.
const TASK_LINE = /^(\s*(?:>\s?)*\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s)/;

function toggleTaskInSource(src, index) {
  src = src.replace(/\r\n|\r/g, '\n');
  const lines = src.split('\n');
  const fm = extractFrontMatter(src);
  // Index of the first line after the front matter block (0 when absent).
  const start = fm.fields ? src.slice(0, src.length - fm.rest.length).split('\n').length - 1 : 0;

  let fence = null;
  let n = 0;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const f = line.replace(/^(?:\s*>\s?)*/, '').match(/^\s*(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    const m = line.match(TASK_LINE);
    if (!m) continue;
    if (n++ === index) {
      lines[i] = m[1] + (m[2] === ' ' ? 'x' : ' ') + line.slice(m[1].length + 1);
      return lines.join('\n');
    }
  }
  return null;
}

// ── Reading Stats ────────────────────────────────────────────────────────────
// Word count and reading time for prose: front matter, code blocks, inline
// code, URLs, HTML tags and Markdown punctuation don't count as words.
const WORDS_PER_MINUTE = 230;

function wordStats(src) {
  const text = extractFrontMatter(String(src).replace(/\r\n|\r/g, '\n')).rest
    .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\1[ \t]*$/gm, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_~=|`\[\]()-]+/g, ' ');
  const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.]*/gu) || []).length;
  return { words, minutes: words ? Math.max(1, Math.round(words / WORDS_PER_MINUTE)) : 0 };
}

// ── Doc Title ────────────────────────────────────────────────────────────────

// `fallback` is the caller-supplied title to use when the doc has no H1 (e.g.
// the current filename) — kept as a parameter rather than reading `location`
// directly so this file stays DOM-free and testable under Node.
function getDocTitle(src, fallback) {
  const { fields, rest } = extractFrontMatter(src.replace(/\r\n|\r/g, '\n'));
  const m = rest.match(/^#\s+(.+)/m);
  if (m) return m[1].replace(/[*_`]/g, '');
  const t = fields && fields.find(f => f.key.toLowerCase() === 'title');
  return t && frontMatterValue(t) ? frontMatterValue(t) : fallback;
}

// Expose for Node (tests); in the browser `module` is undefined and this is a
// no-op, leaving the functions above as plain isolated-world globals.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    esc, slugify, highlight, parseEmojis, parseMath,
    parseInline, parseList, parseTable, parseBlocks,
    parseMarkdown, getDocTitle, sanitizeHtml, isSafeUrl,
    extractFrontMatter, extractFootnotes, toggleTaskInSource, codeBlockHtml, wordStats,
  };
}
