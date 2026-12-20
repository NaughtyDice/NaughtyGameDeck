import {
  SAFETY_RANGES,
  sanitizeSafetyLimits,
  type SafetyLimits,
} from '../../types/ngd';

export interface CalibrationGateOptions {
  limits: SafetyLimits;
  firstLaunch: boolean;
  layout?: 'modal' | 'page';
  onConfirm: (limits: SafetyLimits) => Promise<void> | void;
  onCancel?: () => void;
}

export class CalibrationGate {
  private readonly host: HTMLElement;
  private options: CalibrationGateOptions;
  private draft: SafetyLimits;
  private acknowledged = false;
  private root: HTMLElement | null = null;

  constructor(host: HTMLElement, options: CalibrationGateOptions) {
    this.host = host;
    this.options = options;
    this.draft = sanitizeSafetyLimits(options.limits);
  }

  update(options: CalibrationGateOptions): void {
    this.options = options;
    this.draft = sanitizeSafetyLimits(options.limits);
    this.acknowledged = false;
    if (this.root) {
      this.root.className = this.options.layout === 'page' ? 'ngd-limits' : 'ngd-gate';
      this.render();
    }
  }

  show(): void {
    if (!this.root) {
      this.root = document.createElement('div');
      this.root.className = this.options.layout === 'page' ? 'ngd-limits' : 'ngd-gate';
      this.host.append(this.root);
    }
    this.root.hidden = false;
    this.render();
  }

  hide(): void {
    if (this.root) {
      this.root.hidden = true;
    }
  }

  destroy(): void {
    this.root?.remove();
    this.root = null;
  }

  private render(): void {
    if (!this.root) {
      return;
    }

    const canCancel = !this.options.firstLaunch;
    const page = this.options.layout === 'page';
    const summary = `${this.draft.maxIntensityCap}% · ${this.draft.maxBpmCap} BPM · ${this.draft.strokeMin}–${this.draft.strokeMax}%`;
    const sliders = `
        ${this.sliderMarkup('maxIntensityCap', 'Max Intensity Cap', this.draft.maxIntensityCap, SAFETY_RANGES.maxIntensityCap.min, SAFETY_RANGES.maxIntensityCap.max, '%')}
        ${this.sliderMarkup('maxBpmCap', 'Max BPM Cap', this.draft.maxBpmCap, SAFETY_RANGES.maxBpmCap.min, SAFETY_RANGES.maxBpmCap.max, ' BPM')}
        ${this.sliderMarkup('strokeMin', 'Linear Stroke Min', this.draft.strokeMin, SAFETY_RANGES.strokeMin.min, SAFETY_RANGES.strokeMin.max, '%')}
        ${this.sliderMarkup('strokeMax', 'Linear Stroke Max', this.draft.strokeMax, SAFETY_RANGES.strokeMax.min, SAFETY_RANGES.strokeMax.max, '%')}
        <label class="ngd-ack">
          <input type="checkbox" data-ack ${this.acknowledged ? 'checked' : ''} />
          <span>I confirm these hard limits are comfortable and safe for my hardware</span>
        </label>
        <div class="ngd-gate__actions">
          ${canCancel ? '<button type="button" class="ngd-btn ngd-btn--ghost" data-cancel>Cancel</button>' : ''}
          <button type="button" class="ngd-btn ngd-btn--unlock" data-confirm ${this.acknowledged ? '' : 'disabled'}>
            Confirm &amp; Unlock NGD
          </button>
        </div>`;
    this.root.className = page ? 'ngd-limits' : 'ngd-gate';
    this.root.innerHTML = page
      ? `
      <div class="ngd-tabbar">
        <h1>Safety Limits</h1>
        <span class="ngd-tabbar__pill" data-summary>${summary}</span>
      </div>
      <section class="ngd-limits__card glass-panel">
        ${sliders}
      </section>`
      : `
      <section class="ngd-gate__card glass-panel" role="dialog" aria-modal="true" aria-labelledby="ngd-gate-title">
        <h1 id="ngd-gate-title">Set hard limits before unlock</h1>
        ${sliders}
      </section>
    `;

    this.bind();
  }

  private sliderMarkup(
    key: keyof Pick<SafetyLimits, 'maxIntensityCap' | 'maxBpmCap' | 'strokeMin' | 'strokeMax'>,
    label: string,
    value: number,
    min: number,
    max: number,
    suffix: string,
  ): string {
    return `
      <label class="ngd-slider">
        <span class="ngd-slider__row">
          <span class="ngd-slider__label">${label}</span>
          <span class="ngd-readout" data-readout="${key}">${value}${suffix}</span>
        </span>
        <input type="range" min="${min}" max="${max}" step="1" value="${value}" data-slider="${key}" />
      </label>
    `;
  }

  private bind(): void {
    if (!this.root) {
      return;
    }

    this.root.querySelectorAll<HTMLInputElement>('[data-slider]').forEach((input) => {
      input.addEventListener('input', () => {
        const key = input.dataset.slider as 'maxIntensityCap' | 'maxBpmCap' | 'strokeMin' | 'strokeMax';
        this.draft = sanitizeSafetyLimits({
          ...this.draft,
          [key]: Number(input.value),
        });
        this.syncSlider('maxIntensityCap', '%');
        this.syncSlider('maxBpmCap', ' BPM');
        this.syncSlider('strokeMin', '%');
        this.syncSlider('strokeMax', '%');
        this.syncSummary();
      });
    });

    const ack = this.root.querySelector<HTMLInputElement>('[data-ack]');
    const confirm = this.root.querySelector<HTMLButtonElement>('[data-confirm]');
    ack?.addEventListener('change', () => {
      this.acknowledged = ack.checked;
      if (confirm) {
        confirm.disabled = !this.acknowledged;
      }
    });

    confirm?.addEventListener('click', () => {
      if (!this.acknowledged) {
        return;
      }
      void this.options.onConfirm({
        ...sanitizeSafetyLimits(this.draft),
        calibrated: true,
      });
    });

    this.root.querySelector('[data-cancel]')?.addEventListener('click', () => {
      this.options.onCancel?.();
    });
  }

  private syncSlider(
    key: 'maxIntensityCap' | 'maxBpmCap' | 'strokeMin' | 'strokeMax',
    suffix: string,
  ): void {
    if (!this.root) {
      return;
    }
    const input = this.root.querySelector<HTMLInputElement>(`[data-slider="${key}"]`);
    const readout = this.root.querySelector(`[data-readout="${key}"]`);
    const value = this.draft[key];
    if (input) {
      input.value = String(value);
    }
    if (readout) {
      readout.textContent = `${value}${suffix}`;
    }
  }

  private syncSummary(): void {
    const summary = this.root?.querySelector('[data-summary]');
    if (summary) {
      summary.textContent = `${this.draft.maxIntensityCap}% · ${this.draft.maxBpmCap} BPM · ${this.draft.strokeMin}–${this.draft.strokeMax}%`;
    }
  }
}
