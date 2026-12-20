import { isAllowedBannerImage } from '../../core/ProfileValidator';
import { isHttpsUrl, isTfindexCardUrl, type GameProfile, type LibraryDensity, type LibraryEntry, type LibraryFilter, type LibrarySort } from '../../types/ngd';

function bannerSrc(profile: GameProfile): string {
  const banner = profile.bannerImage;
  if (!banner || !isAllowedBannerImage(banner)) {
    return '';
  }
  if (banner.startsWith('profiles/banners/')) {
    return `ngd-banner://asset/${banner}`;
  }
  return banner;
}

export interface LibraryGridOptions {
  entries: LibraryEntry[];
  query: string;
  filter: LibraryFilter;
  sort: LibrarySort;
  density: LibraryDensity;
  collapsedSections: Record<string, boolean>;
  notice: string;
  toast: string;
  catalogStatus: string;
  newProfileIds: string[];
  maintainerMode: boolean;
  isDevBuild: boolean;
  showPendingDrafts: boolean;
  pendingCount: number;
  activeTitle: string;
  onQuery: (query: string) => void;
  onFilter: (filter: LibraryFilter) => void;
  onSort: (sort: LibrarySort) => void;
  onDensity: (density: LibraryDensity) => void;
  onToggleSection: (sectionId: string) => void;
  onLocate: (profileId: string) => void;
  onUnlink: (profileId: string) => void;
  onHandsFree: (profileId: string, enabled: boolean) => void;
  onOpenOfficial: (profileId: string) => void;
  onSaveOfficial: (profileId: string, url: string) => void;
  onDeleteCustom: (profileId: string) => void;
  onSetStarterUrl: (profileId: string, url: string) => void;
  onApproveStarter: (profileId: string) => void;
  onRemoveStarter: (profileId: string) => void;
  onLaunch: (profileId: string) => void;
  onImport: () => void;
  onAddHtml: () => void;
  onRequestGame: () => void;
  onCheckProfiles: () => void;
  onFavorite: (profileId: string) => void;
  onIgnore: (profileId: string) => void;
  onCover: (profileId: string) => void;
  onClearCover: (profileId: string) => void;
  onTogglePending: () => void;
}

type LibraryDialog = { kind: 'delete' | 'remove-starter'; profileId: string };

interface LibrarySection {
  id: string;
  title: string;
  entries: LibraryEntry[];
}

export class LibraryGrid {
  private readonly host: HTMLElement;
  private options: LibraryGridOptions;
  private root: HTMLElement | null = null;
  private restoreSearchFocus = false;
  private dialog: LibraryDialog | null = null;

  constructor(host: HTMLElement, options: LibraryGridOptions) {
    this.host = host;
    this.options = options;
  }

  mount(): void {
    this.root = document.createElement('div');
    this.root.className = 'ngd-library';
    this.host.append(this.root);
    this.render();
  }

  update(options: LibraryGridOptions, restoreSearchFocus = false): void {
    this.options = options;
    this.restoreSearchFocus = restoreSearchFocus;
    this.render();
  }

  scrollTop(): number {
    return this.root?.scrollTop ?? 0;
  }

  restoreScroll(top: number): void {
    if (this.root) {
      this.root.scrollTop = top;
    }
  }

  private render(): void {
    if (!this.root) {
      return;
    }
    const { query, filter, sort, density, notice, toast, catalogStatus, activeTitle } = this.options;
    const hiddenCount = this.options.entries.filter((entry) => entry.ignored).length;
    const sections = this.sections();
    const visibleCount = sections.reduce((sum, section) => sum + section.entries.length, 0);
    this.root.classList.toggle('is-compact', density === 'compact');
    this.root.innerHTML = `
      ${toast ? `<p class="ngd-library__toast" role="status">${escapeHtml(toast)}</p>` : ''}
      ${activeTitle ? `<p class="ngd-library__now">Gameplay HUD preview: ${escapeHtml(activeTitle)}</p>` : ''}
      ${catalogStatus ? `<p class="ngd-library__status" role="status">${escapeHtml(catalogStatus)}</p>` : ''}
      ${notice ? `<p class="ngd-library__notice">${escapeHtml(notice)}</p>` : ''}
      <div class="ngd-library__toolbar">
        <div class="ngd-library__bar">
          <button type="button" class="ngd-btn ngd-btn--unlock ngd-library__add" data-add-html title="Add a local HTML or desktop game you already have">+ Add Local Game</button>
          <button type="button" class="ngd-btn ngd-btn--ghost" data-request-game title="Open the plain-text GitHub game request form">Request a Game ↗</button>
          <button type="button" class="ngd-btn ngd-btn--ghost ngd-library__refresh" data-check-profiles title="Look for newly approved profiles">
            ${this.refreshIcon()}
            <span>Check Updates</span>
          </button>
          ${this.options.maintainerMode === true ? '<button type="button" class="ngd-btn ngd-btn--ghost" data-import title="Import a custom .json haptic/DOM profile">+ Import Profile (.json)</button>' : ''}
          <input class="ngd-library__search" type="search" placeholder="Filter games..." value="${escapeHtml(query)}" data-search />
        </div>
        <div class="ngd-library__filters">
          <div class="ngd-library__pills" role="group" aria-label="Library status">
            ${this.pill('all', 'All', filter)}
            ${this.pill('favorites', '★ Favorites', filter)}
            ${this.pill('ready', 'Ready', filter)}
            ${this.pill('discover', 'Discover', filter)}
            ${this.pill('hidden', `Hidden (${hiddenCount})`, filter)}
          </div>
          <div class="ngd-library__view">
            <label class="ngd-library__sort">
              <span>Sort</span>
              <select data-sort>
                ${this.sortOption('favorites-ready', 'Favorites & Ready', sort)}
                ${this.sortOption('recent', 'Recently Played', sort)}
                ${this.sortOption('title', 'Title A–Z', sort)}
                ${this.sortOption('engine', 'Engine', sort)}
              </select>
            </label>
            <div class="ngd-library__density" role="group" aria-label="View density">
              <button type="button" class="ngd-library__density-btn ${density === 'comfortable' ? 'is-active' : ''}" data-density="comfortable" title="Grid" aria-label="Grid" aria-pressed="${density === 'comfortable' ? 'true' : 'false'}">${this.gridIcon()}</button>
              <button type="button" class="ngd-library__density-btn ${density === 'compact' ? 'is-active' : ''}" data-density="compact" title="Shelf" aria-label="Shelf" aria-pressed="${density === 'compact' ? 'true' : 'false'}">${this.shelfIcon()}</button>
            </div>
            ${
              this.options.isDevBuild
                ? `<button type="button" class="ngd-library__pending ${this.options.showPendingDrafts ? 'is-active' : ''}" data-pending-toggle aria-pressed="${this.options.showPendingDrafts ? 'true' : 'false'}">Pending (${this.options.pendingCount})</button>`
                : ''
            }
          </div>
        </div>
      </div>
      ${
        visibleCount === 0
          ? `<p class="ngd-muted">${this.emptyMessage()}</p>`
          : sections.map((section) => this.sectionMarkup(section)).join('')
      }
      ${this.dialogMarkup()}
    `;
    this.bind();
  }

  private sections(): LibrarySection[] {
    const visible = this.visibleEntries();
    if (this.options.filter === 'hidden') {
      return visible.length > 0 ? [{ id: 'hidden', title: 'Hidden', entries: this.sortEntries(visible) }] : [];
    }
    const favorites = visible.filter((entry) => entry.favorite);
    const ready = visible.filter((entry) => !entry.favorite && entry.fileReady);
    const discover = visible.filter((entry) => !entry.favorite && !entry.fileReady);
    const sections: LibrarySection[] = [];
    if ((this.options.filter === 'all' || this.options.filter === 'favorites') && favorites.length > 0) {
      sections.push({ id: 'favorites', title: '★ Favorites', entries: this.sortEntries(favorites) });
    }
    if ((this.options.filter === 'all' || this.options.filter === 'ready') && ready.length > 0) {
      sections.push({ id: 'ready', title: 'Ready to Play', entries: this.sortEntries(ready) });
    }
    if ((this.options.filter === 'all' || this.options.filter === 'discover') && discover.length > 0) {
      sections.push({
        id: 'discover',
        title: `✨ Discover Approved Profiles (${discover.length})`,
        entries: this.sortEntries(discover),
      });
    }
    return sections;
  }

  private visibleEntries(): LibraryEntry[] {
    const needle = this.options.query.trim().toLowerCase();
    return this.options.entries.filter((entry) => {
      if (this.options.filter === 'hidden') {
        if (!entry.ignored) {
          return false;
        }
      } else if (entry.ignored) {
        return false;
      } else if (this.options.filter === 'favorites' && !entry.favorite) {
        return false;
      } else if (this.options.filter === 'ready' && !entry.fileReady) {
        return false;
      } else if (this.options.filter === 'discover' && (entry.fileReady || entry.favorite)) {
        return false;
      }
      return this.matchesQuery(entry, needle);
    });
  }

  private matchesQuery(entry: LibraryEntry, needle: string): boolean {
    if (!needle) {
      return true;
    }
    const haystack = `${entry.profile.title} ${entry.profile.creator} ${entry.profile.description} ${entry.profile.engine}`.toLowerCase();
    return haystack.includes(needle);
  }

  private sortEntries(entries: LibraryEntry[]): LibraryEntry[] {
    const sorted = [...entries];
    const sort = this.options.sort;
    sorted.sort((left, right) => {
      if (sort === 'recent') {
        const leftPlayed = left.link?.lastPlayed ?? '';
        const rightPlayed = right.link?.lastPlayed ?? '';
        if (leftPlayed !== rightPlayed) {
          return rightPlayed.localeCompare(leftPlayed);
        }
      }
      if (sort === 'engine') {
        const engine = left.profile.engine.localeCompare(right.profile.engine);
        if (engine !== 0) {
          return engine;
        }
      }
      if (sort === 'favorites-ready') {
        const leftRank = rankEntry(left);
        const rightRank = rankEntry(right);
        if (leftRank !== rightRank) {
          return leftRank - rightRank;
        }
      }
      return left.profile.title.localeCompare(right.profile.title);
    });
    return sorted;
  }

  private sectionCollapsed(sectionId: string): boolean {
    if (this.options.filter !== 'all') {
      return false;
    }
    if (sectionId === 'discover') {
      return this.options.collapsedSections.discover !== false;
    }
    return this.options.collapsedSections[sectionId] === true;
  }

  private sectionMarkup(section: LibrarySection): string {
    const collapsed = this.sectionCollapsed(section.id);
    return `
      <section class="ngd-library__section ${collapsed ? 'is-collapsed' : ''}" data-section="${section.id}">
        <button type="button" class="ngd-library__section-toggle" data-section-toggle="${section.id}" aria-expanded="${collapsed ? 'false' : 'true'}">
          <span class="ngd-library__chevron" aria-hidden="true">▾</span>
          <span class="ngd-library__section-title">${escapeHtml(section.title)}</span>
          <span class="ngd-library__count">${section.entries.length}</span>
        </button>
        <div class="ngd-library__panel" ${collapsed ? 'inert' : ''}>
          <div class="ngd-library__grid">
            ${section.entries.map((entry) => this.card(entry)).join('')}
          </div>
        </div>
      </section>
    `;
  }

  private emptyMessage(): string {
    if (this.options.entries.length === 0) {
      return 'No games linked yet — click + Add Local Game to begin.';
    }
    return 'No profiles match this filter.';
  }

  private pill(filter: LibraryFilter, label: string, current: LibraryFilter): string {
    return `<button type="button" class="ngd-library__pill ${current === filter ? 'is-active' : ''}" data-filter="${filter}">${label}</button>`;
  }

  private refreshIcon(): string {
    return '<svg class="ngd-library__glyph" width="13" height="13" viewBox="0 0 14 14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M11.4 7A4.4 4.4 0 1 1 9.7 3.4"/><path fill="currentColor" d="M9.2 1.6h3.2v3.2z"/></svg>';
  }

  private gridIcon(): string {
    return '<svg class="ngd-library__glyph" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="1.5" y="1.5" width="4.5" height="4.5" rx="1" fill="currentColor"/><rect x="8" y="1.5" width="4.5" height="4.5" rx="1" fill="currentColor"/><rect x="1.5" y="8" width="4.5" height="4.5" rx="1" fill="currentColor"/><rect x="8" y="8" width="4.5" height="4.5" rx="1" fill="currentColor"/></svg>';
  }

  private shelfIcon(): string {
    return '<svg class="ngd-library__glyph" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="1.5" y="2" width="11" height="2.2" rx="0.8" fill="currentColor"/><rect x="1.5" y="5.9" width="11" height="2.2" rx="0.8" fill="currentColor"/><rect x="1.5" y="9.8" width="11" height="2.2" rx="0.8" fill="currentColor"/></svg>';
  }

  private sortOption(value: LibrarySort, label: string, current: LibrarySort): string {
    return `<option value="${value}" ${current === value ? 'selected' : ''}>${label}</option>`;
  }

  private card(entry: LibraryEntry): string {
    const { profile, link, fileReady, favorite, custom } = entry;
    const coverUrl = bannerSrc(profile);
    const handsFree = link?.handsFreeDefault === true;
    const desktop = link?.launchType === 'executable';
    const pageUrl = fileReady ? entry.officialUrl : profile.officialUrl;
    const showPage = isHttpsUrl(pageUrl);
    const pageLabel = isTfindexCardUrl(pageUrl) ? 'TFindex Card ↗' : 'Official Page ↗';
    const missingSavedFile = Boolean(link?.localHtmlPath) && !fileReady;
    const pending = this.options.isDevBuild && this.options.showPendingDrafts && profile.approvalStatus !== 'approved';
    return `
      <article class="ngd-profile-card" data-profile="${escapeHtml(profile.id)}">
        <div class="ngd-cover ngd-card-cover ${coverUrl ? 'has-photo' : ''}" style="--cover-hue: ${escapeHtml(profile.accentHue)}">
          ${coverUrl ? `<img class="ngd-cover__photo" src="${escapeHtml(coverUrl)}" alt="" data-cover-photo />` : ''}
          <span class="ngd-cover__engine">${escapeHtml(profile.engine)}</span>
          <span class="ngd-cover__meta">
            ${this.options.newProfileIds.includes(profile.id) ? '<span class="ngd-cover__new">NEW</span>' : ''}
            <span class="ngd-cover__status ${fileReady ? 'is-ready' : 'is-missing'}">${fileReady ? '● Ready' : '○ Locate File'}</span>
            ${!fileReady && !entry.ignored ? `<button type="button" class="ngd-cover__hide" data-ignore title="Not Interested (Hide from shelf)" aria-label="Not Interested (Hide from shelf)">${this.hideIcon()}</button>` : ''}
            <button type="button" class="ngd-cover__star ${favorite ? 'is-on' : ''}" data-favorite aria-pressed="${favorite ? 'true' : 'false'}" title="Favorite" aria-label="Favorite">${this.starIcon()}</button>
          </span>
        </div>
        <div class="ngd-profile-card__body">
          <h2 class="ngd-card-title">${escapeHtml(profile.title)}</h2>
          ${pending ? '<p class="ngd-pending">PENDING APPROVAL</p>' : ''}
          ${profile.creator ? `<p class="ngd-card-creator"><span>by</span><span class="ngd-card-creator__name">${escapeHtml(profile.creator)}</span></p>` : ''}
          <p class="ngd-card-desc">${escapeHtml(profile.description)}</p>
          ${missingSavedFile ? '<p class="ngd-library__warn">Saved game file is missing. Locate it again.</p>' : ''}
          ${desktop ? '' : `<div class="ngd-handsfree" role="group" aria-label="Hands-free overlay for ${escapeHtml(profile.title)}">
            <span>Hands-Free Overlay</span>
            <button type="button" class="ngd-handsfree__option ${handsFree ? 'is-active' : ''}" data-hands="on">ON</button>
            <button type="button" class="ngd-handsfree__option ${handsFree ? '' : 'is-active'}" data-hands="off">OFF</button>
          </div>`}
          <div class="ngd-profile-card__actions">
            ${
              fileReady
                ? `<button type="button" class="ngd-btn ngd-btn--unlock" data-launch>▶ Launch</button>
                   <button type="button" class="ngd-btn ngd-btn--ghost" data-locate title="Select a newer version or updated local game file">Update File</button>
                   <button type="button" class="ngd-btn ngd-btn--ghost" data-unlink>Unlink</button>`
                : `<button type="button" class="ngd-btn ngd-btn--unlock" data-locate>Link Local Game</button>`
            }
            ${showPage ? `<button type="button" class="ngd-btn ngd-btn--ghost" data-official>${pageLabel}</button>` : ''}
            ${entry.ignored ? '<button type="button" class="ngd-btn ngd-btn--ghost" data-restore>Restore</button>' : ''}
            ${custom ? '<button type="button" class="ngd-btn ngd-btn--ghost ngd-btn--danger" data-remove>Remove</button>' : ''}
          </div>
          ${
            pending && !custom
              ? `<div class="ngd-maintainer">
                   <input class="ngd-maintainer__url" type="url" value="${escapeHtml(profile.officialUrl)}" placeholder="Paste creator-approved https:// URL" data-set-url-input spellcheck="false" />
                   <div class="ngd-maintainer__actions">
                     <button type="button" class="ngd-btn ngd-btn--ghost" data-set-url>Set URL</button>
                     <button type="button" class="ngd-btn ngd-btn--ghost" data-approve title="Approve &amp; publish to approved-profiles/">Approve</button>
                     <button type="button" class="ngd-btn ngd-btn--ghost ngd-btn--danger" data-remove-starter title="Delete pending draft and clear config entry">Remove</button>
                   </div>
                 </div>`
              : ''
          }
        </div>
      </article>
    `;
  }

  private starIcon(): string {
    return '<svg class="ngd-cover__glyph" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path fill="currentColor" d="M7 1.05 8.72 4.54l3.85.56-2.79 2.72.66 3.84L7 9.84l-3.44 1.82.66-3.84L1.43 5.1l3.85-.56L7 1.05z"/></svg>';
  }

  private hideIcon(): string {
    return '<svg class="ngd-cover__glyph" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.05" fill="none" stroke="currentColor" stroke-width="1.45"/><path d="M3.45 10.55 10.55 3.45" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/></svg>';
  }

  private bind(): void {
    if (!this.root) {
      return;
    }
    const search = this.root.querySelector<HTMLInputElement>('[data-search]');
    search?.addEventListener('input', () => {
      this.restoreSearchFocus = true;
      this.options.onQuery(search.value);
    });
    if (search && this.restoreSearchFocus) {
      search.focus();
      const end = search.value.length;
      search.setSelectionRange(end, end);
      this.restoreSearchFocus = false;
    }

    this.root.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((button) => {
      button.addEventListener('click', () => {
        const filter = button.dataset.filter;
        if (filter === 'all' || filter === 'favorites' || filter === 'ready' || filter === 'discover' || filter === 'hidden') {
          this.options.onFilter(filter);
        }
      });
    });
    this.root.querySelector('[data-import]')?.addEventListener('click', () => {
      this.options.onImport();
    });
    this.root.querySelector('[data-add-html]')?.addEventListener('click', () => {
      this.options.onAddHtml();
    });
    this.root.querySelector('[data-request-game]')?.addEventListener('click', () => {
      this.options.onRequestGame();
    });
    this.root.querySelector('[data-check-profiles]')?.addEventListener('click', () => {
      this.options.onCheckProfiles();
    });
    this.root.querySelector<HTMLSelectElement>('[data-sort]')?.addEventListener('change', (event) => {
      const value = (event.currentTarget as HTMLSelectElement).value;
      if (value === 'favorites-ready' || value === 'recent' || value === 'title' || value === 'engine') {
        this.options.onSort(value);
      }
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-density]').forEach((button) => {
      button.addEventListener('click', () => {
        const density = button.dataset.density;
        if (density === 'comfortable' || density === 'compact') {
          this.options.onDensity(density);
        }
      });
    });
    this.root.querySelector('[data-pending-toggle]')?.addEventListener('click', () => {
      this.options.onTogglePending();
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-section-toggle]').forEach((button) => {
      button.addEventListener('click', () => {
        const sectionId = button.dataset.sectionToggle;
        if (sectionId) {
          this.options.onToggleSection(sectionId);
        }
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-profile]').forEach((card) => {
      const profileId = card.dataset.profile;
      if (!profileId) {
        return;
      }
      card.querySelector('[data-favorite]')?.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.options.onFavorite(profileId);
      });
      card.querySelector('[data-ignore]')?.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.options.onIgnore(profileId);
      });
      card.querySelector('[data-restore]')?.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.options.onIgnore(profileId);
      });
      card.querySelector('[data-locate]')?.addEventListener('click', () => {
        this.options.onLocate(profileId);
      });
      card.querySelector('[data-unlink]')?.addEventListener('click', () => {
        this.options.onUnlink(profileId);
      });
      card.querySelector('[data-launch]')?.addEventListener('click', () => {
        this.options.onLaunch(profileId);
      });
      card.querySelector('[data-official]')?.addEventListener('click', () => {
        this.options.onOpenOfficial(profileId);
      });
      card.querySelector('[data-remove]')?.addEventListener('click', () => {
        this.dialog = { kind: 'delete', profileId };
        this.render();
      });
      card.querySelector('[data-set-url]')?.addEventListener('click', () => {
        const input = card.querySelector<HTMLInputElement>('[data-set-url-input]');
        this.options.onSetStarterUrl(profileId, input?.value ?? '');
      });
      card.querySelector('[data-approve]')?.addEventListener('click', () => {
        this.options.onApproveStarter(profileId);
      });
      card.querySelector('[data-remove-starter]')?.addEventListener('click', () => {
        this.dialog = { kind: 'remove-starter', profileId };
        this.render();
      });
      card.querySelector<HTMLImageElement>('[data-cover-photo]')?.addEventListener('error', (event) => {
        (event.currentTarget as HTMLImageElement).remove();
      });
      card.querySelectorAll<HTMLButtonElement>('[data-hands]').forEach((button) => {
        button.addEventListener('click', () => {
          this.options.onHandsFree(profileId, button.dataset.hands === 'on');
        });
      });
    });
    this.bindDialog();
  }

  private dialogMarkup(): string {
    const dialog = this.dialog;
    if (!dialog) {
      return '';
    }
    const entry = this.options.entries.find((item) => item.profile.id === dialog.profileId);
    const title = entry?.profile.title ?? 'this profile';
    if (dialog.kind === 'delete' || dialog.kind === 'remove-starter') {
      const starter = dialog.kind === 'remove-starter';
      return `
        <div class="ngd-modal" role="presentation">
          <div class="ngd-modal__card" role="dialog" aria-modal="true" aria-labelledby="ngd-dialog-title">
            <h2 id="ngd-dialog-title">Remove ${escapeHtml(title)}</h2>
            <p>${
              starter
                ? 'This deletes the starter profile, any published copy, and its saved library link. The local game file stays where it is.'
                : 'This removes the custom profile from the library. The HTML file on your disk stays where it is.'
            }</p>
            <div class="ngd-modal__actions">
              <button type="button" class="ngd-btn ngd-btn--ghost" data-dialog-cancel>Cancel</button>
              <button type="button" class="ngd-btn ngd-btn--danger" data-dialog-confirm>Remove</button>
            </div>
          </div>
        </div>
      `;
    }
    return '';
  }

  private bindDialog(): void {
    if (!this.root || !this.dialog) {
      return;
    }
    const dialog = this.dialog;
    this.root.querySelector('[data-dialog-cancel]')?.addEventListener('click', () => {
      this.dialog = null;
      this.render();
    });
    this.root.querySelector('[data-dialog-confirm]')?.addEventListener('click', () => {
      const profileId = dialog.profileId;
      const kind = dialog.kind;
      this.dialog = null;
      if (kind === 'remove-starter') {
        this.options.onRemoveStarter(profileId);
        return;
      }
      this.options.onDeleteCustom(profileId);
    });
  }
}

function rankEntry(entry: LibraryEntry): number {
  if (entry.favorite) {
    return 0;
  }
  if (entry.fileReady) {
    return 1;
  }
  return 2;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
