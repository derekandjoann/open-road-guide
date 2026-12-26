#!/usr/bin/env python3
"""
sameness.py - the search-quality build check. Reads built HTML; standard library only.

Usage
  New articles, on every build:
    python3 sameness.py <folder> --baseline <file.json>
  New data pages (coin, trailer, word, city), which share a layout on purpose:
    python3 sameness.py <folder> --data --baseline <file.json>
  A quick look at some pages, without a baseline:
    python3 sameness.py <folder> [--data] --new <file> [<file> ...]
  What has gone out of date on a site (add --today 2027-01-02 to look ahead):
    python3 sameness.py <folder> --fresh
  The numbers for a whole set, and a gate on them:
    python3 sameness.py <folder> [--gate [--articles] [--max-shared 0.6] [--min-unique 150]]

Results for each new page
  REWORK  fix it before delivering. This fails the check.
  LOOK    read it and decide. Sometimes it's right for the page.
  OK      nothing found, which isn't proof the page is worth reading.

What gets a REWORK
  Question    An article has no question recorded in the baseline file, or another
              page already answers the same one. Record it like this, main question
              first, then the follow-ups the page also answers:
                "questions": {"guides/break-a-cd.html": ["Can I break a CD if rates
                go up, and what would it cost me?", "What if it's callable?"]}
  Structure   An article uses the site's standing headings or opening, or shares 40%
              of its headings with one other page. A data page has too much text in
              common with the set, or almost nothing of its own.
  Wording     An em dash outside a quotation, or too many of the habits that separate
              AI drafts from human writing: semicolons, mid-sentence colons, "X, not
              Y" and stock phrases.
  Encyclopedia  Two or more stock headings such as Overview, History or Conclusion.
  Mistakes    Doubled words, ",,", leftover template code, visible HTML entities or
              Markdown, and a published or modified date in the future.

What gets a LOOK
  Thin sections, few outside sources, one habit over its limit, no contractions, no
  "you", a dictionary-style opening, a year in the title that's old or decoration, a
  very short question, or an opening that doesn't touch the question. Pages in other
  languages skip the wording rules.

The baseline
  The first run records the pages that already exist, so they aren't judged. After
  that only pages missing from the file are. Pages that pass are added. A page marked
  REWORK isn't, so the check keeps failing until it's fixed. To keep one on purpose,
  add its path to the file by hand and say so in the handoff.

Where the limits come from
  Google publishes none. The structure limits were set in December 2026 so that Provo
  and GreyPeptides articles pass and DigitalWealthSource's one-frame articles fail.
  The wording limits were set so that none of 81 pages written by people goes over
  (blogs, essays, extension services and agencies, mostly from before 2020). Em dashes
  are a house rule; plenty of people use them. Wording is there for the reader. It
  doesn't explain why a site dropped.

Exit status: 0 = report only, or passed; 1 = a check failed; 2 = usage error.
"""
import argparse, datetime, glob, html, json, math, os, re, statistics, sys
from collections import Counter
from html.parser import HTMLParser
from urllib.parse import urlparse

VERSION = "2026-12-22"

SKIP = {"script", "style", "nav", "header", "footer", "aside", "noscript",
        "svg", "form", "template", "button", "select"}
CHROME = {"nav", "header", "footer", "script", "style", "noscript", "form", "template"}
MAIN = {"main", "article"}
GROUP = {"ul", "ol", "table", "blockquote", "dl", "details", "figure"}
BLOCKS = GROUP | {"h1", "h2", "h3", "p", "pre"}
LINES = {"p", "li", "h1", "h2", "h3", "h4", "td", "th", "dt", "dd", "blockquote", "figcaption"}
CODELIKE = {"pre", "code", "kbd", "samp"}
CODE = {"p": "P", "ul": "L", "ol": "L", "dl": "L", "table": "T", "blockquote": "Q",
        "pre": "C", "h2": "H", "h3": "H"}
NAMES = {"P": "paragraph", "L": "list", "T": "table", "Q": "quote", "C": "code", "H": "heading"}
RUN = 8            # words in a shared-text run
OPENING = 6        # content blocks compared at the top of a page
MIN_PARA = 12      # words before a <p> counts as a paragraph rather than a label
WORD = re.compile(r"[a-z0-9\u00e0-\u00ff']+")
FURNITURE = re.compile(
    r"^(sources?( and .*)?|references?|citations?|further reading|see also|footnotes?|notes?|"
    r"related( (guides?|articles?|pages?|reading|tools?|topics?|links?|stories|posts?|on .*|from .*))?|"
    r"more (on|from|about|like|guides?|articles?|reading|stories|posts?)\b.*|"
    r"read next|keep reading|up next.*|next steps?|you may also like|(on|in) this page|"
    r"contents|table of contents|about the (author|reviewer)s?|share( this)?|comments?|"
    r"newsletter.*|subscribe.*|.*\bby email|get updates.*)$")
NOT_SOURCES = re.compile(
    r"(pexels|pixabay|unsplash|wikimedia|flickr|openverse|creativecommons|facebook|twitter|"
    r"instagram|pinterest|linkedin|whatsapp|addtoany|googletagmanager|maps\.google|"
    r"google\.com/maps|//(www\.)?x\.com/|apple\.com/maps)", re.I)
SHARED_HOSTS = re.compile(r"(doi\.org|nih\.gov|arxiv\.org|govinfo\.gov|congress\.gov|ecfr\.gov|"
                          r"federalregister\.gov|courtlistener\.com|archive\.org)$")

SMALL = set("a an and are at be by can do does for from how i if in into is it its of on or s t that the "
            "their this to vs was we what when where which who why with you your".split())
ASKING = SMALL | set(
    "about after all already also am any as because before but could did each every first get gets give go got "
    "had has have he her his just know last like make makes me mean more most much many my need new no not now "
    "off one only our out over really same she should so some still take than them then there these they thing "
    "things those through too under until up us use very want were will without would".split())

VOCAB = {}         # word -> shared int, which keeps very large sets small in memory
LIMITS = {"frame": 0.25, "thin": 0.65, "opening": 0.60}
TWIN = 0.40        # share of its headings a new article may have in common with any one page
THIN_DATA = 300    # own words under which a data page gets a LOOK; a question, not a target

# Wording. Each habit: what to call it, how to spot it, how many per 1,000 words of prose.
STOCK_PHRASES = re.compile(r"\b(?:" + "|".join((
    # the famous ones
    r"delv(?:e|es|ed|ing)", r"tapestr(?:y|ies)", r"testament to", r"in today's (?:fast|digital|modern|ever)[\w-]*",
    r"(?:ever|rapidly|constantly)[- ](?:evolving|changing)", r"(?:evolving|competitive|regulatory|digital|broader) landscape",
    r"navigat(?:e|es|ing) (?:the|this|these) (?:complex\w*|landscape|world|maze|intricac\w+|process)", r"nestled", r"boasts",
    r"hidden gems?", r"game[- ]chang(?:er|ing)", r"unlock(?:s|ing)? (?:the|your|new)", r"look no further",
    r"plays? an? (?:crucial|vital|key|pivotal|significant|central|critical) role", r"pivotal", r"underscor(?:es?|ing)",
    r"showcas(?:es?|ing)", r"foster(?:s|ing)", r"garner(?:s|ed|ing)?", r"intrica(?:te|cies)", r"meticulous(?:ly)?",
    r"multifaceted", r"holistic", r"bustling", r"vibrant", r"transformative", r"cutting-edge", r"groundbreaking",
    r"seamless(?:ly)?", r"furthermore", r"moreover", r"let's (?:dive|explore|unpack|break)", r"dive (?:in|into|deeper)",
    r"whether you're an? [^.]{2,40} or an?", r"in conclusion", r"it'?s (?:important|worth) (?:to note|noting|remembering|mentioning)",
    r"embark(?:s|ing)? on", r"elevate your", r"supercharge", r"a (?:plethora|myriad) of",
    # the ones that replaced them
    r"worth (?:knowing|understanding|repeating|a (?:quick )?look)", r"sits (?:at|between|somewhere)",
    r"the (?:short|honest|quick|straight) (?:answer|version|truth|take)", r"honest(?:ly)?", r"in plain (?:english|terms|language|words)",
    r"here(?:'s| is| are) (?:the (?:thing|catch|part|kicker|short|honest)|what|how|why|where)", r"the catch",
    r"matters more than", r"(?:is|are) (?:very )?real(?=[,.])", r"quietly", r"(?:nobody|no one) (?:tells|mentions|talks about|warns)",
    r"treat (?:it|this|that|them|these|those|any|every) as", r"earns? (?:its|their) (?:place|keep|spot)",
    r"heavy lifting", r"does the work", r"load-bearing", r"unglamorous", r"on paper", r"the part (?:that|nobody|people|most)",
    r"the real (?:question|story|answer|issue|cost|risk|test|win|trick|lesson) is", r"that's the (?:point|trade|catch|trick|whole)",
    r"not (?:just|only|merely|simply) [^.;]{2,60}(?:, but|; it|\. It|, it)",
)) + r")\b", re.I)
HABITS = (
    ("semicolons", re.compile(r";"), 4),
    ("mid-sentence colons", re.compile(r"[a-z]: (?!https?:)[a-z]"), 4),
    ("\"X, not Y\"", re.compile(r", not (?!sure|yet|all|every|many|much|to mention|only|just|even|necessarily|including)[a-z]", re.I), 2),
    ("stock phrases", STOCK_PHRASES, 2),
)
HABIT_HITS, HABIT_WORDS = 3, 150      # fewer hits or words than this and a rate means nothing
EM_DASH = re.compile(r"\u2014|[a-z,)] \u2013 [a-z(]")
SHORT_FORM = re.compile(r"\b(?:\w+(?:n't|'re|'ll|'ve|'d|'m)|(?:it|that|there|here|what|who|he|she|let|where|how)'s)\b", re.I)
LONG_FORM = re.compile(r"\b(?:(?:is|are|was|were|do|does|did|has|have|had|can|could|will|would|should) not|cannot|"
                       r"(?:it|that|there|they|you|we) (?:is|are|will|have))\b", re.I)

ENTRY_HEADINGS = re.compile(
    r"^(an? )?(overview|introduction|background|(brief |short )?history( of .*)?|origins?|definition|"
    r"(types|kinds|benefits|advantages|disadvantages|uses|applications|characteristics|causes|importance|significance|features) of .*|"
    r"(key )?(benefits|advantages|disadvantages|uses|applications|characteristics|features|types|properties|significance|"
    r"importance|legacy|impact|challenges|takeaways|facts|points|concepts)|pros and cons|advantages and disadvantages|"
    r"challenges and .*|future (outlook|directions?|of .*)|conclusions?|summary|final thoughts|wrapping up|understanding .*)$")
ENTRY_OPENING = re.compile(r"^(?:an? |the )?(?P<subject>[^.?!,;]{2,80}?),? (?:\([^)]*\),? )?(?:is|are|was|were|refers to|means) "
                           r"(?:an?|the|one of|any|defined as)\b", re.I)
LABEL_LINE = re.compile(r"\b(verified|last checked|updated|published|photo|illustration|affiliate|by the .{2,30}(desk|editors|team))\b", re.I)

MISTAKES = (
    ("a doubled word", re.compile(r"\b(the|to|of|and|is|for|with|by|or|as|be|are|your|this|from|if|but|can|will)\s+\1\b")),
    ("doubled punctuation", re.compile(r",,|;;")),
    ("leftover template code", re.compile(r"\{\{|\}\}|\$\{|\[object Object\]|\bNaN\b|[$#:=(]\s?undefined\b|[Ll]orem ipsum|\bTODO:|\bTKTK\b")),
    ("a visible HTML entity", re.compile(r"&(?:amp|nbsp|quot|lt|gt|[lr][sd]quo|[mn]dash|#\d{2,5});")),
    ("visible Markdown", re.compile(r"(?<![\w*])\*\*[^*\s][^*]{0,80}\*\*|\]\(https?:|^#{2,4} ")),
)
FILL_IN = re.compile(r"\[insert\b[^\]]*\]", re.I)
BRACKET_YEAR = re.compile(r"[(\[]\s*(?:updated\s+)?(?:for\s+)?20\d\d(?:\s+(?:update|guide|edition))?\s*[)\]]", re.I)
LOOSE_YEAR = re.compile(r"(?:[,:|\u2013\u2014-]\s*20\d\d\s*$)|\bin 20\d\d\b", re.I)
MONTHS = {m: i + 1 for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split())}
SHOWN_DATE = re.compile(r"\b(?:updated|published|posted|modified|checked|verified|reviewed|as of)\b[:,]?\s*(?:on\s+)?"
                        r"((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\.?\s+(\d{1,2}),?\s+(20\d\d)", re.I)


class Page(HTMLParser):
    """Collects main-content words, top-level blocks, and the text of each line a reader sees."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = self.main = self.code = self.quote = self.cited = 0
        self.body, self.maintext = [], []
        self.blocks, self.open = [], []       # block = [tag, text parts, was inside main]
        self.lines, self.inline = [], []      # line = [tag, text parts, was inside main, parts that are the page's own words]
        self.links, self.host, self.chrome = [], "", 0   # links outside nav, header and footer

    def handle_starttag(self, tag, attrs):
        if tag == "link" and not self.host:
            d = dict(attrs)
            if (d.get("rel") or "").lower() == "canonical":
                self.host = site_of(d.get("href") or "")
        self.chrome += tag in CHROME
        if tag == "a":
            href = dict(attrs).get("href") or ""
            away = href.startswith(("http://", "https://"))
            self.cited = int(away and site_of(href) != self.host)
            if away and not self.chrome:
                self.links.append(href)
        if tag in SKIP:
            self.skip += 1
            return
        if tag in MAIN:
            self.main += 1
        self.code += tag in CODELIKE
        self.quote += tag in ("blockquote", "q", "cite")
        if tag == "br" and self.inline:
            self.inline[-1][1].append(" ")
        if self.skip:
            return
        if tag in LINES:
            line = [tag, [], bool(self.main), []]
            self.lines.append(line)
            self.inline.append(line)
        if tag not in BLOCKS:
            return
        nested = any(b[0] in GROUP for b in self.open)
        block = [tag, [], bool(self.main)]
        if not nested:
            self.blocks.append(block)
        if not nested or tag in GROUP:
            self.open.append(block)

    def handle_endtag(self, tag):
        if tag in CHROME and self.chrome:
            self.chrome -= 1
        if tag == "a":
            self.cited = 0
        if tag in SKIP and self.skip:
            self.skip -= 1
            return
        if tag in MAIN and self.main:
            self.main -= 1
        if tag in CODELIKE and self.code:
            self.code -= 1
        if tag in ("blockquote", "q", "cite") and self.quote:
            self.quote -= 1
        for stack in (self.open, self.inline):
            for i in range(len(stack) - 1, -1, -1):
                if stack[i][0] == tag:
                    del stack[i:]
                    break

    def handle_data(self, data):
        if self.skip:
            return
        self.body.append(data)
        if self.main:
            self.maintext.append(data)
        for b in self.open:
            b[1].append(data)
        if self.inline and not self.code:
            self.inline[-1][1].append(data)
            if not self.quote and not self.cited:
                self.inline[-1][3].append(data)


def site_of(url):
    """example.com for https://www.example.com/page; keeps co.uk-style endings whole."""
    try:
        parts = (urlparse(url).hostname or "").lower().split(".")
    except ValueError:
        return ""
    keep = 3 if len(parts) > 2 and len(parts[-1]) == 2 and len(parts[-2]) <= 3 else 2
    return ".".join(parts[-keep:])


def squash(parts, glue=" "):
    return re.sub(r"\s+", " ", glue.join(parts)).strip()


def heading_key(text):
    """'Is $40,000 Enough in 2026?' and 'Is $50,000 Enough in 2027?' are the same heading."""
    return re.sub(r"\s+", " ", re.sub(r"[^a-z\u00e0-\u00ff ]", " ", text.lower())).strip()


def tag_text(pattern, source):
    m = re.search(pattern, source, re.S | re.I)
    return squash([html.unescape(re.sub(r"<[^>]+>", " ", m.group(1)))]) if m else ""


def page_title(source):
    """The title without the site's name: 'Cascade Springs | Provo.com' gives 'Cascade Springs'."""
    t = tag_text(r"<title[^>]*>(.*?)</title>", source)
    cut = re.split(r"\s+[|\u00b7\u2013\u2014-]\s+(?=[^|\u00b7\u2013\u2014]*$)", t)
    return cut[0] if len(cut[0].split()) >= 2 else t


def code_dates(source):
    """datePublished and dateModified from the page's JSON-LD, as {'datePublished': '2026-12-01', ...}."""
    found = {}
    for k, v in re.findall(r'"(datePublished|dateModified)"\s*:\s*"(\d{4}-\d\d-\d\d)', source):
        found[k] = max(v, found.get(k, ""))
    return found


def read(path, notes=None):
    """One page's words, headings, sections and sources. `notes` is today's date when the page is to be judged."""
    with open(path, encoding="utf-8", errors="replace") as f:
        source = f.read()
    p = Page()
    p.feed(source)
    main_words = WORD.findall(" ".join(p.maintext).lower())
    in_main = len(main_words) >= 50
    words = main_words if in_main else WORD.findall(" ".join(p.body).lower())
    blocks = [(b[0], squash(b[1])) for b in p.blocks if b[2] or not in_main]

    headings, sections, opening, current = [], [], [], None
    for tag, text in blocks:
        n = len(text.split())
        if tag in ("h2", "h3"):
            key = heading_key(text)
            if key and not FURNITURE.match(key):
                headings.append(key)
            if tag == "h2":
                if current is not None:
                    sections.append(current)
                current = None if FURNITURE.match(key or "sources") else 0
        elif tag == "p" and n >= MIN_PARA and current is not None:
            current += 1
        if len(opening) < OPENING and tag in CODE and not (tag == "p" and n < MIN_PARA):
            opening.append(CODE[tag])
    if current is not None:
        sections.append(current)
    sources = set()
    for href in p.links:
        site = site_of(href)
        if site and site != p.host and not NOT_SOURCES.search(href):
            sources.add(href.split("#")[0].rstrip("/") if SHARED_HOSTS.search(site) else site)
    page = {"path": path, "words": [VOCAB.setdefault(w, len(VOCAB)) for w in words], "headings": headings,
            "sections": sections, "opening": "".join(opening), "sources": len(sources), "title": page_title(source)}
    if notes:
        judge_text(page, [x for x in p.lines if x[2] or not in_main], source, words, notes)
    return page


def plain(text):
    return text.replace("\u2019", "'").replace("\u2018", "'").replace("\u201c", '"').replace("\u201d", '"')


def around(text, m, width=34):
    a, b = max(0, m.start() - width), min(len(text), m.end() + width)
    return ("..." if a else "") + text[a:b].strip() + ("..." if b < len(text) else "")


def labels_year(text):
    """The latest year a title names; '2026-27' counts as 2027. 0 when there isn't one."""
    years = [int(y) for y in re.findall(r"\b(20[0-4]\d)\b", text)]
    years += [2000 + int(b) for a, b in re.findall(r"\b20(\d\d)\s*[-\u2013/]\s*(\d\d)\b", text) if int(b) == int(a) + 1]
    return max(years, default=0)


def judge_text(page, lines, source, words, today):
    """Everything one page shows on its own: what to fix, what to look at, and its opening words."""
    fix, look, tags = [], [], []
    whole = [(t, plain(squash(parts, ""))) for t, parts, _, _ in lines]
    # quotations are other people's words, so wording is judged without them
    own = [(t, re.sub(r'"[^"]{1,400}"', '""', plain(squash(parts, "")))) for t, _, _, parts in lines]
    paras = [x for t, x in own if t == "p" and len(x.split()) >= MIN_PARA]
    prose = "\n".join(paras)
    n = len(prose.split())

    # Mistakes a reader would notice
    for name, pattern in MISTAKES:
        hits = [(x, m) for t, x in whole for m in [pattern.search(x)] if m]
        if hits:
            fix.append(f"{name} ({len(hits)}): \"{around(*hits[0])}\"")
            tags.append(name)
    blank = next(((x, m) for t, x in whole for m in [FILL_IN.search(x)] if m), None)
    if blank:
        look.append(f"a blank to fill in, which is right only in a sample letter: \"{around(*blank)}\"")
        tags.append("a blank to fill in")
    dates = code_dates(source)
    late = [k for k, v in dates.items() if v > today]
    if late:
        fix.append(f"{late[0]} is in the future ({dates[late[0]]})")
        tags.append("a date in the future")

    # Wording. The limits come from English pages, so a translated page skips them.
    lang = re.search(r"<html[^>]*\blang=[\"']?([a-z]{2})", source, re.I)
    if lang and lang.group(1).lower() != "en":
        own, paras, prose, n = [], [], "", 0
    dashes = [(x, m) for t, x in own if t not in ("td", "th") for m in EM_DASH.finditer(x) if m.start() > 1]
    if dashes:
        fix.append(f"{len(dashes)} em dash{'es' if len(dashes) > 1 else ''}: \"{around(*dashes[0])}\"")
        tags.append("em dashes")
    page["habits"], over = {}, []
    for name, pattern, limit in HABITS:
        hits = list(pattern.finditer(prose))
        rate = len(hits) / n * 1000 if n else 0
        page["habits"][name] = rate
        if n >= HABIT_WORDS and len(hits) >= HABIT_HITS and rate > limit:
            if pattern is STOCK_PHRASES:
                sample = ", ".join(f"\"{h}\"" for h, _ in Counter(m.group(0).lower() for m in hits).most_common(5))
            else:
                sample = "\"" + around(prose.replace("\n", " "), hits[0], 26) + "\""
            over.append((rate / limit, f"{len(hits)} {name} in {n} words (limit {limit} per 1,000): {sample}"))
    page["phrases"] = Counter(m.group(0).lower() for m in STOCK_PHRASES.finditer(prose))
    (fix if len(over) >= 2 or any(r > 2 for r, _ in over) else look).extend(text for _, text in over)
    short, long = len(SHORT_FORM.findall(prose)), len(LONG_FORM.findall(prose))
    if long >= 5 and short < 0.1 * (short + long):
        look.append(f"almost no contractions ({long} places to use one, {short} used); it reads stiff")
        tags.append("almost no contractions")

    # Encyclopedia entries
    headings = [heading_key(x) for t, x in whole if t in ("h2", "h3")]
    stock = [h for h in headings if ENTRY_HEADINGS.match(h)]
    if stock:
        (fix if len(stock) > 1 else look).append("encyclopedia headings: " + ", ".join(f"\"{h}\"" for h in stock[:5]))
        tags.append("encyclopedia headings")
    openers = [x for t, x in whole if t == "p" and len(x.split()) >= MIN_PARA and not LABEL_LINE.search(x[:90])]
    first = openers[0] if openers else ""
    h1 = tag_text(r"<h1[^>]*>(.*?)</h1>", source)
    m = ENTRY_OPENING.match(first)
    if m and stems(m.group("subject")) & stems(h1 or page["title"]):
        look.append("it opens with a definition, the way an encyclopedia does")
        tags.append("opens with a definition")
    if n >= 300 and not re.search(r"\byou(r|rs|'\w+)?\b", prose, re.I):
        look.append("it never speaks to the reader (no \"you\")")
        tags.append("never says \"you\"")

    # Years in the title
    this_year = int(today[:4])
    shown = " / ".join(dict.fromkeys(x for x in (page["title"], h1) if x))
    year = labels_year(shown)
    if year and this_year - 2 <= year < this_year:
        look.append(f"the title says {year} and it's {this_year}: \"{shown[:90]}\"")
        tags.append("an old year in the title")
    elif BRACKET_YEAR.search(shown):
        look.append(f"the year in the title is decoration, so it'll be wrong next January: \"{shown[:90]}\"")
        tags.append("a year as decoration in the title")

    page.update(fix=fix, look=look, tags=tags, first=" ".join(first.split()[:45]), prose=n,
                lead=stems(" ".join(" ".join(openers).split()[:130])), text=stems(" ".join(words)))


def stem(word):
    word = re.sub(r"'\w*$", "", word)
    for end in ("ing", "ies", "ied", "ed"):
        if word.endswith(end) and len(word) - len(end) >= 3:
            word = word[:-len(end)]
            break
    else:
        if word.endswith("s") and not word.endswith("ss") and len(word) > 3:
            word = word[:-1]
    word = re.sub(r"([bdgklmnprt])\1$", r"\1", word)
    return word.rstrip("ey") if len(word) > 3 else word


def stems(text):
    return {stem(w) for w in WORD.findall(text.lower()) if w not in ASKING}


def runs(ws):
    return [hash(tuple(ws[i:i + RUN])) for i in range(len(ws) - RUN + 1)]


def collect(targets):
    files = []
    for t in targets:
        if os.path.isdir(t):
            for root, _, names in os.walk(t):
                files += [os.path.join(root, n) for n in names if n.endswith((".html", ".htm"))]
        elif os.path.isfile(t):
            files.append(t)
        else:
            files += [f for f in glob.glob(t, recursive=True) if f.endswith((".html", ".htm"))]
    return sorted(set(os.path.normpath(f) for f in files))


def pct(x):
    return f"{x:.0%}"


def label(path):
    """break-a-cd.html, or break-a-cd/ when the file is break-a-cd/index.html."""
    folder, name = os.path.split(path)
    return os.path.basename(folder) + "/" if name.startswith("index.") and folder else name


def frame_share(page, stock):
    hs = page["masked"]
    return sum(h in stock for h in hs) / len(hs) if hs else 0.0


def thin_share(page):
    s = page["sections"]
    return sum(n <= 1 for n in s) / len(s) if s else 0.0


def spell(opening):
    return ", ".join(NAMES[c] for c in opening) or "no content blocks"


def mask_names(pages, learn=None):
    """Replace words few pages use with *, so 'Fees in Duluth' and 'Fees in Renton' match.

    A heading made mostly of page-specific words, or whose shared words are all small
    ones like "the" and "to", is kept as it is, so it can't match.
    """
    learn = learn or pages
    df = Counter(w for p in learn for w in {w for h in p["headings"] for w in h.split()})
    cut = max(2, 0.1 * len(learn))
    for p in pages:
        out = []
        for h in p["headings"]:
            words = h.split()
            kept = [w for w in words if df[w] >= cut]
            if len(kept) * 2 >= len(words) and any(w not in SMALL for w in kept):
                h = re.sub(r"\*( \*)+", "*", " ".join(w if df[w] >= cut else "*" for w in words))
            out.append(h)
        p["masked"] = out


def stock_headings(pages, share):
    df = Counter(h for p in pages for h in set(p["masked"]))
    cut = max(2, math.ceil(share * len(pages)))
    return {h: c / len(pages) for h, c in df.items() if c >= cut}


def learn_template(pages, share, sample):
    """The 8-word runs that appear on at least `share` of the pages, and how many pages were read."""
    learn = pages[::max(1, math.ceil(len(pages) / sample))]
    df = Counter()
    for p in learn:
        df.update(set(runs(p["words"])))
    cutoff = max(2, math.ceil(share * len(learn)))
    return {h for h, c in df.items() if c >= cutoff}, len(learn)


def shared_text(page, template):
    """(share of the page's words inside template runs, words outside them)."""
    ws = page["words"]
    covered = [False] * len(ws)
    for i, h in enumerate(runs(ws)):
        if h in template:
            covered[i:i + RUN] = [True] * RUN
    cov = sum(covered)
    return (cov / len(ws) if ws else 1.0), len(ws) - cov


def check_question(page, asked, taken, old, a):
    """(rework, look) for the question a page says it answers. `taken` maps other pages to theirs."""
    if not asked:
        return [f"no question recorded. What does the reader want to know? Put it under \"questions\" in "
                f"{os.path.basename(a.baseline)}:  \"{a.keys[page['path']]}\": [\"...?\"]"], []
    main, rework, look = asked[0], [], []
    want = stems(main)
    for path, theirs in taken.items():
        other = stems(theirs[0])
        if want and other and len(want & other) / len(want | other) >= 0.75:
            rework.append(f"{a.keys.get(path, path)} already answers this question (\"{theirs[0]}\"). Put the answer on one page")
            break
    else:
        for q in old:
            other = stems(q["title"])
            if len(want & other) >= 3 and len(want & other) / len(want | other) >= 0.6:
                look.append(f"does {label(q['path'])} answer this already? (\"{q['title'][:80]}\")")
                break
    if len(main.split()) < 5:
        look.append("the question is very short; is that all of it, with the reader's situation in it?")
    missing = want - page["lead"]
    straight = re.match(r"(yes|no|it depends|nobody knows)\b", page["first"], re.I)     # it answers without repeating the question
    if want and not straight and len(missing) / len(want) > 0.5:
        look.append("the opening doesn't touch the question; the answer belongs in the first two sentences")
    for extra in asked[1:]:
        need = stems(extra)
        if need and len(need - page["text"]) / len(need) > 0.4:
            look.append(f"does the page answer this? \"{extra}\"")
    return rework, look


def show(page, rework, look, asked=None, extra=""):
    print(f"{'REWORK' if rework else 'LOOK  ' if look else 'OK    '}  {page['path']}{extra}")
    if asked:
        print(f"        asks:  {asked[0]}" + (f" (+{len(asked) - 1} more)" if len(asked) > 1 else ""))
    if page["first"]:
        print(f"        opens: {page['first']}...")
    for x in rework + look:
        print(f"        - {x}")


def check_new_data(new, old, a):
    """Judge new data pages by their substance; a shared layout is expected on these."""
    template, _ = learn_template(old, a.shared, a.sample)
    mask_names(new, learn=old)
    mask_names(old)
    stock = stock_headings(old, a.stock)
    thin, a.reworks = 0, set()
    print(f"Comparing {len(new)} new data page(s) with {len(old)} already in the set.\n")
    for p in new:
        share, unique = shared_text(p, template)
        rework, look = [], []
        if share > a.max_shared:
            rework.append(f"{pct(share)} of its text is shared with the set (limit {pct(a.max_shared)})")
        if unique < a.min_unique:
            rework.append(f"only {unique} words of its own (at least {a.min_unique} expected)")
        if not p["sources"]:
            look.append("it links to no outside source")
        if a.min_unique <= unique < THIN_DATA:
            look.append("it has little of its own; would a table row or one combined page serve as well?")
        elif p["sources"] == 1 and frame_share(p, stock) >= 0.5 and thin_share(p) >= 0.9:
            look.append("one source, a shared layout and one-paragraph sections; what does this page add?")
        thin += bool(look)
        rework += p["fix"]
        look += p["look"]
        if rework:
            a.reworks.add(p["path"])
        show(p, rework, look, extra=f"  ({pct(share)} shared, {unique} words of its own)")
    if thin * 2 > len(new):
        print("\nMost of these pages are thin. Before building more, show Giode the thinnest one beside a "
              "single page that covers the whole set.")
    failed = len(a.reworks)
    print(f"\nCHECK FAILED: {failed} page(s) to rework." if failed else "\nCHECK PASSED")
    return 1 if failed else 0


def check_new(new, old, a):
    """Judge each new article against the pages already in the set."""
    mask_names(new, learn=old)
    mask_names(old)
    stock = stock_headings(old, a.stock)
    openings = Counter(p["opening"] for p in old if p["opening"])
    a.reworks = set()
    print(f"Comparing {len(new)} new page(s) with {len(old)} already in the set.\n")
    for p in new:
        if len(p["words"]) < 20:
            a.reworks.add(p["path"])
            print(f"REWORK  {p['path']}\n        - almost no text; use the prerendered or rendered HTML\n")
            continue
        repeated = [h for h in dict.fromkeys(p["masked"]) if h in stock]
        frame, thin = frame_share(p, stock), thin_share(p)
        same_open = openings[p["opening"]] / len(old) if p["opening"] else 0
        rework, look, asked = [], [], None
        if a.questions is not None:
            asked = a.questions.get(p["path"])
            taken = {q: v for q, v in a.questions.items() if q != p["path"] and v}
            rework, look = check_question(p, asked, taken, old, a)
        if len(repeated) >= 2 and frame > a.max_frame:
            rework.append(f"{pct(frame)} of its headings are standing headings on this site")
            framed = True
        else:
            framed = False
        if same_open > a.max_opening:
            rework.append(f"it opens in the same order as {pct(same_open)} of the set ({spell(p['opening'])})")
            framed = True
        own = set(p["masked"])
        twins = sorted(((len(own & set(q["masked"])), q["path"]) for q in new + old if q is not p), reverse=True)
        shared, twin = twins[0]
        if not framed and shared >= 2 and shared / len(own) > a.max_frame:
            both = own & set(next(q for q in new + old if q["path"] == twin)["masked"])
            names = dict(zip(p["masked"], p["headings"]))
            note = (f"it shares {shared} of its {len(own)} headings with {label(twin)}: "
                    + "; ".join(f"\"{names[h]}\"" for h in sorted(both)[:5]))
            (rework if shared >= 3 and shared / len(own) >= TWIN else look).append(note)
        if len(p["sections"]) >= 4 and thin > a.max_thin:
            look.append(f"{pct(thin)} of its sections hold one paragraph or none")
        if p["sources"] < 2:
            look.append(f"it links to {p['sources'] or 'no'} outside source{'' if p['sources'] == 1 else 's'}; "
                        "articles use two or more independent ones where they exist")
        rework += p["fix"]
        look += p["look"]
        if rework:
            a.reworks.add(p["path"])
        show(p, rework, look, asked)
        if repeated:
            print("        repeated headings: " + "; ".join(f"\"{h}\" ({pct(stock[h])} of pages)" for h in repeated[:8]))
        print()
    failed = len(a.reworks)
    print(f"CHECK FAILED: {failed} page(s) to rework." if failed else "CHECK PASSED")
    return 1 if failed else 0


def run_baseline(files, a):
    """Judge only the pages the baseline file doesn't know about yet."""
    if len(a.targets) != 1 or not os.path.isdir(a.targets[0]):
        print("--baseline needs exactly one folder.")
        return 2
    root = a.targets[0]
    names = {os.path.relpath(f, root).replace(os.sep, "/"): f for f in files}

    def save(pages, questions):
        with open(a.baseline, "w", encoding="utf-8") as f:
            json.dump({"questions": questions, "pages": sorted(pages)}, f, indent=1, ensure_ascii=False)

    if not os.path.exists(a.baseline):
        save(names, {})
        print(f"Baseline created with {len(names)} existing pages: {a.baseline}\n"
              "Pages in it are not judged, so create it before adding new ones.")
        return 0
    try:
        with open(a.baseline, encoding="utf-8") as f:
            data = json.load(f)
        known, questions = set(data["pages"]), dict(data.get("questions") or {})
        asked = {k: [q.strip() for q in ([v] if isinstance(v, str) else v) if q.strip()] for k, v in questions.items()}
    except (ValueError, KeyError, TypeError, AttributeError):
        print(f"{a.baseline} isn't a baseline file this script wrote. Fix it or restore it; don't delete it to pass.")
        return 2
    new = {n: f for n, f in names.items() if n not in known}
    old = [f for n, f in names.items() if n in known]
    if not new:
        print(f"No new pages since the baseline ({len(old)} known).\nCHECK PASSED")
        return 0
    if len(old) < 3:
        print(f"Need at least 3 existing pages to compare against; found {len(old)}.")
        return 2
    a.questions = {names.get(k, k): v for k, v in asked.items()}
    a.keys = {f: n for n, f in names.items()}
    judge = check_new_data if a.data else check_new
    code = judge([read(f, a.today) for f in new.values()], [read(f) for f in old], a)
    passed = {n for n, f in new.items() if f not in a.reworks}
    if passed:
        save(known | passed, questions)
        print(f"{len(passed)} new page(s) added to the baseline.")
    return code


def freshness(files, a):
    """List what a reader would see as out of date."""
    today, this_year = a.today, int(a.today[:4])
    recent = range(this_year - 2, this_year)          # a page about 2008 isn't out of date
    root = os.path.commonpath(files) if len(files) > 1 else os.path.dirname(files[0])
    decor, subject, below, foot, urls, stale, undated, modified = [], [], [], 0, 0, [], 0, Counter()
    for path in files:
        with open(path, encoding="utf-8", errors="replace") as f:
            source = f.read()
        name = os.path.relpath(path, root)
        title, h1 = page_title(source), tag_text(r"<h1[^>]*>(.*?)</h1>", source)
        shown = title if labels_year(title) in recent else h1
        if labels_year(shown) in recent:
            (decor if BRACKET_YEAR.search(shown) or LOOSE_YEAR.search(shown) else subject).append((name, shown))
        else:
            desc = tag_text(r"<meta[^>]+name=[\"']description[\"'][^>]+content=\"([^\"]*)\"", source)
            heads = [tag_text(r"(.*)", h) for h in re.findall(r"<h[23][^>]*>(.*?)</h[23]>", source, re.S | re.I)]
            hit = next((x for x in [desc] + heads if labels_year(x) in recent), "")
            if hit:
                below.append((name, hit))
        m = re.search(r"(?:\u00a9|&copy;|&#169;|copyright)\s*(?:20\d\d\s*[-\u2013]\s*)?(20\d\d)", source, re.I)
        foot += bool(m) and int(m.group(1)) < this_year
        canonical = re.search(r"rel=[\"']canonical[\"'][^>]*href=[\"']([^\"']+)", source)
        urls += labels_year(canonical.group(1) if canonical else name) in recent
        dates = code_dates(source)
        if dates.get("dateModified"):
            modified[dates["dateModified"]] += 1
        text = re.sub(r"<[^>]+>", " ", re.sub(r"(?s)<(script|style)\b.*?</\1>", " ", source))
        seen = [f"{y}-{MONTHS[mo[:3].lower()]:02d}-{int(d):02d}" for mo, d, y in SHOWN_DATE.findall(re.sub(r"\s+", " ", text))]
        undated += not seen
        last = max([x for x in seen if x <= today] or [dates.get("dateModified") or dates.get("datePublished") or ""])
        if last and (datetime.date.fromisoformat(today) - datetime.date.fromisoformat(last)).days > a.stale:
            stale.append((last, name))

    def block(head, rows):
        if rows:
            print(f"\n{head}: {len(rows)}")
            for x, y in rows[:a.top]:
                print(f"    {x}  |  {y[:100]}")
            if len(rows) > a.top:
                print(f"    ... and {len(rows) - a.top} more (--top {len(rows)} lists them all)")

    print(f"Freshness on {today}: {len(files)} pages")
    block("Old year in the title or main heading, probably decoration. Drop the year", decor)
    block("Old year in the title or main heading, probably part of the subject. Update the facts first, then the year", subject)
    block("Old year in the description or a section heading only", below)
    block(f"Newest date shown on the page is over {a.stale} days old. Check its facts again", sorted(stale))
    if foot:
        print(f"\nOld copyright year on {foot} pages. Fix the template once, and drop the year so it can't go stale again.")
    if urls:
        print(f"\nOld year in the web address of {urls} pages. Leave those alone; changing a live address costs more than it fixes.")
    if undated:
        print(f"\nNo date a reader can see on {undated} pages.")
    if modified:
        day, count = modified.most_common(1)[0]
        if count >= 20 and count >= 0.25 * sum(modified.values()):
            print(f"\n{count} pages carry the same modified date, {day}. That's right only if what they say changed that day.")
    print("\nThese are places to look. A tax year, a season, a law's date or a news story keeps its own year.")
    return 0


def main():
    ap = argparse.ArgumentParser(description="The search-quality build check: sameness, questions, wording and freshness.")
    ap.add_argument("targets", nargs="+", help="folders, files or globs of built HTML")
    ap.add_argument("--new", nargs="+", metavar="FILE", help="judge these pages against the rest of the set")
    ap.add_argument("--baseline", metavar="FILE",
                    help="judge only pages missing from this file, and add the ones that pass")
    ap.add_argument("--data", action="store_true",
                    help="with --new or --baseline: judge data pages by text of their own, not by layout or question")
    ap.add_argument("--fresh", action="store_true", help="list old years, old dates and other signs of age")
    ap.add_argument("--today", default=datetime.date.today().isoformat(), metavar="YYYY-MM-DD", help="pretend it's this date")
    ap.add_argument("--stale", type=int, default=180, help="with --fresh: days before a page's newest date counts as old")
    ap.add_argument("--shared", type=float, default=0.5, help="share of pages a text run must appear on to count as template")
    ap.add_argument("--stock", type=float, default=0.3, help="share of pages a heading must appear on to count as repeated")
    ap.add_argument("--max-shared", type=float, default=0.6, help="highest shared-text figure allowed on a page")
    ap.add_argument("--min-unique", type=int, default=150, help="fewest unique words allowed on a page")
    ap.add_argument("--articles", action="store_true", help="gate: also apply the structure limits, for article sets")
    ap.add_argument("--max-frame", type=float, default=LIMITS["frame"], help="structure limit: repeated share of a page's headings")
    ap.add_argument("--max-thin", type=float, default=LIMITS["thin"], help="structure limit: share of sections with one paragraph or none")
    ap.add_argument("--max-opening", type=float, default=LIMITS["opening"], help="structure limit: share of pages opening in the same order")
    ap.add_argument("--top", type=int, help="how many pages to list")
    ap.add_argument("--sample", type=int, default=2000, help="pages used to learn shared text on very large sets")
    ap.add_argument("--gate", action="store_true", help="exit 1 when a limit is broken")
    a = ap.parse_args()
    a.questions = None
    try:
        a.today = datetime.date.fromisoformat(a.today).isoformat()
    except ValueError:
        print("--today needs a date like 2027-01-02.")
        return 2
    print(f"search-quality check, version {VERSION}")

    files = collect(a.targets)
    if a.fresh:
        a.top = a.top or 100
        if not files:
            print("No pages found.")
            return 2
        return freshness(files, a)
    a.top = 10 if a.top is None else a.top
    if a.baseline:
        return run_baseline(files, a)
    if a.new:
        new_files = collect(a.new)
        if not new_files:
            print("No new pages found at: " + " ".join(a.new))
            return 2
        old_files = [f for f in files if f not in set(new_files)]
        if len(old_files) < 3:
            print(f"Need at least 3 existing pages to compare against; found {len(old_files)}.")
            return 2
        judge = check_new_data if a.data else check_new
        return judge([read(f, a.today) for f in new_files], [read(f) for f in old_files], a)

    if len(files) < 3:
        print(f"Need at least 3 pages to compare; found {len(files)}.")
        return 2

    pages = []
    for f in files:
        p = read(f, a.today)
        p.pop("text")
        p.pop("lead")
        pages.append(p)
    mask_names(pages)
    n = len(pages)

    template, learned = learn_template(pages, a.shared, a.sample)
    stats = [(*shared_text(p, template), len(p["words"]), p["path"]) for p in pages]

    shares = [s[0] for s in stats]
    uniques = [s[1] for s in stats]
    empty = [s for s in stats if s[2] < 20]
    base = os.path.commonpath(files)

    print(f"Pages: {n}" + (f" (shared text learned from {learned})" if learned < n else ""))
    if empty:
        print(f"WARNING: {len(empty)} page(s) have almost no text. Client-rendered pages can't be measured; "
              "use the prerendered or rendered HTML.")

    print("\nTEXT")
    print(f"  Shared text: median {pct(statistics.median(shares))}, worst {pct(max(shares))}")
    print(f"  Unique words per page: median {int(statistics.median(uniques))}, lowest {min(uniques)}")

    stock = stock_headings(pages, a.stock)
    with_heads = [p for p in pages if p["headings"]]
    frames = [frame_share(p, stock) for p in with_heads]
    print("\nSTRUCTURE")
    if not frames:
        frame_med = 0.0
        print("  Repeated headings: no h2/h3 headings to compare.")
    else:
        frame_med = statistics.median(frames)
        print(f"  Repeated headings: {pct(frame_med)} of a typical page's headings, worst {pct(max(frames))}")
        for h, c in sorted(stock.items(), key=lambda kv: -kv[1])[:10]:
            print(f"      {pct(c):>4} of pages: \"{h}\"")
    openings = Counter(p["opening"] for p in pages if p["opening"])
    open_share = 0.0
    if openings:
        o, c = openings.most_common(1)[0]
        open_share = c / n
        print(f"  Opening: {pct(open_share)} of pages open in the same order ({spell(o)}); {len(openings)} different openings")
    depth = Counter(min(s, 3) for p in pages for s in p["sections"])
    total = sum(depth.values())
    thin = (depth[0] + depth[1]) / total if total else 0.0
    if total:
        print(f"  Section depth: {pct(thin)} hold one paragraph or none, {pct(depth[2] / total)} hold two, "
              f"{pct(depth[3] / total)} hold three or more")
    linked = [p["sources"] for p in pages]
    print("\nSOURCES")
    print(f"  Outside sources linked per page: median {statistics.median(linked):g}; "
          f"{pct(sum(x < 2 for x in linked) / n)} of pages link to fewer than two")

    print("\nWORDING, YEARS AND MISTAKES")
    long_enough = [p for p in pages if p["prose"] >= HABIT_WORDS]
    if long_enough:
        for name, _, limit in HABITS:
            rates = [p["habits"][name] for p in long_enough]
            print(f"  {name}: median {statistics.median(rates):.1f} per 1,000 words; "
                  f"{pct(sum(r > limit for r in rates) / len(rates))} of pages over the limit of {limit}")
        phrases = Counter()
        for p in long_enough:
            phrases.update(p["phrases"])
        if phrases:
            print("  Commonest stock phrases: " + ", ".join(f"\"{k}\" ({v})" for k, v in phrases.most_common(6)))
    notes = Counter(t for p in pages for t in p["tags"])
    for k, v in notes.most_common(12):
        print(f"  {pct(v / n):>4} of pages: {k}")

    if a.top:
        print(f"\nMost shared text:")
        for share, uniq, w, f in sorted(stats, key=lambda s: (-s[0], s[1]))[:a.top]:
            print(f"  {share:4.0%}  {uniq:5d} unique / {w:5d} words  {os.path.relpath(f, base)}")

    if not a.gate:
        return 0
    fails = []
    over = sum(s > a.max_shared for s in shares)
    under = sum(u < a.min_unique for u in uniques)
    if over:
        fails.append(f"{over} page(s) over {pct(a.max_shared)} shared text")
    if under:
        fails.append(f"{under} page(s) under {a.min_unique} unique words")
    if a.articles:
        if frame_med > a.max_frame:
            fails.append(f"repeated headings make up {pct(frame_med)} of a typical page's headings (limit {pct(a.max_frame)})")
        if thin > a.max_thin:
            fails.append(f"{pct(thin)} of sections hold one paragraph or none (limit {pct(a.max_thin)})")
        if open_share > a.max_opening:
            fails.append(f"{pct(open_share)} of pages open in the same order (limit {pct(a.max_opening)})")
    print()
    for x in fails:
        print(f"GATE FAIL: {x}")
    if not fails:
        print("GATE PASS")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
