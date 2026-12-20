export type TfindexEngine = 'Twine / SugarCube' | 'Harlowe' | 'HTML5';

export interface TfindexCardDraft {
  title: string;
  creator: string;
  engine: TfindexEngine;
  description: string;
  officialUrl: string;
}

export type TfindexParseResult = { ok: true; card: TfindexCardDraft } | { ok: false; error: string };

export function parseTfindexCard(html: string, officialUrl: string): TfindexParseResult {
  const quiet = stripActiveMarkup(html);
  const articles = extractGameArticles(quiet);
  const hashId = hashGameId(officialUrl);
  let cardHtml = '';

  if (hashId) {
    cardHtml = articles.find((article) => article.id === hashId)?.html ?? '';
    if (!cardHtml) {
      return { ok: false, error: 'That TFindex URL does not point at a game card on the page.' };
    }
  } else if (articles.length === 1) {
    cardHtml = articles[0]?.html ?? '';
  } else if (articles.length > 1) {
    return {
      ok: false,
      error: 'That page lists more than one game. Paste the card URL, including its #game- anchor.',
    };
  } else {
    cardHtml = quiet;
  }

  const title = headingText(cardHtml);
  if (!title) {
    return { ok: false, error: 'Could not find a title on that TFindex card.' };
  }

  const creator = creatorText(cardHtml) || 'Independent';
  const summary = summaryText(cardHtml);
  const description =
    summary || 'Saved from a TFindex card. Link the HTML file you already have. NGD did not download this game.';

  return {
    ok: true,
    card: {
      title: title.slice(0, 80),
      creator: creator.slice(0, 80),
      engine: engineText(cardHtml),
      description: clip(description, 400),
      officialUrl,
    },
  };
}

function hashGameId(cardUrl: string): string {
  try {
    const hash = decodeURIComponent(new URL(cardUrl).hash.replace(/^#/, ''));
    return hash.startsWith('game-') ? hash : '';
  } catch {
    return '';
  }
}

function stripActiveMarkup(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*$/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*$/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
}

function extractGameArticles(html: string): { id: string; html: string }[] {
  const articles: { id: string; html: string }[] = [];
  const openRe = /<article\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(html)) !== null) {
    const attrs = match[1] ?? '';
    const idMatch = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrs);
    const id = idMatch?.[1] ?? idMatch?.[2] ?? '';
    if (!id.startsWith('game-')) {
      continue;
    }
    const end = findArticleEnd(html, openRe.lastIndex);
    if (end === -1) {
      continue;
    }
    articles.push({ id, html: html.slice(match.index, end) });
    openRe.lastIndex = end;
  }
  return articles;
}

function findArticleEnd(html: string, from: number): number {
  const token = /<\/?article\b[^>]*>/gi;
  token.lastIndex = from;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = token.exec(html)) !== null) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        return token.lastIndex;
      }
    } else {
      depth += 1;
    }
  }
  return -1;
}

function headingText(card: string): string {
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(card);
  const h3 = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(card);
  const raw = h1?.[1] ?? h3?.[1] ?? '';
  return plainText(raw)
    .replace(/\s*(?:↗|->)+\s*$/u, '')
    .trim();
}

function creatorText(card: string): string {
  const span = /by\s*<span\b[^>]*>([\s\S]*?)<\/span>/i.exec(card);
  const fromSpan = plainText(span?.[1] ?? '');
  if (fromSpan) {
    return fromSpan;
  }
  const by = /\bby\s+(.{1,80})/i.exec(plainText(card));
  const name = (by?.[1] ?? '').split(/\s+(?:tfgames\.site|itch\.io|languages:)/i)[0] ?? '';
  return name.trim();
}

function summaryText(card: string): string {
  const paragraphs = [...card.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((match) => plainText(match[1] ?? ''))
    .filter((text) => text.length > 40 && !/^by\s+/i.test(text));
  return paragraphs[0] ?? '';
}

function engineText(card: string): TfindexEngine {
  const block = /<dt\b[^>]*>\s*Engine\s*<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/i.exec(card);
  const label = plainText(block?.[1] ?? '');
  const haystack = label || plainText(card);
  if (/harlowe/i.test(haystack)) {
    return 'Harlowe';
  }
  if (/html\s*\/\s*twine|sugarcube|\btwine\b/i.test(haystack)) {
    return 'Twine / SugarCube';
  }
  return 'HTML5';
}

function plainText(value: string): string {
  return decodeHtml(value.replace(/<[^>]+>/g, ' '))
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  const sliced = value.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim();
}

function decodeHtml(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}
