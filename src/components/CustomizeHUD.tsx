import { useState } from 'react';
import type {
  CharacterCustomization,
  CustomizerFocusPreset,
  HairStyleId,
} from '../game/characterConfig';
import {
  BRACELET_PRESETS,
  CLASSIC_TOP_PRESETS,
  DEFAULT_CUSTOMIZATION,
  EYEWEAR_PRESETS,
  FACE_ARCHETYPE_PRESETS,
  FOOTWEAR_STYLE_PRESETS,
  HAIR_COLOR_PRESETS,
  HAIR_STYLE_PRESETS,
  LOWER_COLOR_PRESETS,
  LOWER_STYLE_PRESETS,
  NECKLACE_PRESETS,
  RINGS_PRESETS,
  SKIN_TONE_PRESETS,
  STREETWEAR_STYLE_PRESETS,
  UPPER_COLOR_PRESETS,
} from '../game/characterConfig';

export interface CustomizeHUDProps {
  customization: CharacterCustomization;
  focusPreset: CustomizerFocusPreset;
  onChange: (next: CharacterCustomization) => void;
  onFocusPresetChange: (preset: CustomizerFocusPreset) => void;
  onPlayPov: () => void;
}

type CustomizerTab = 'face-hair' | 'streetwear' | 'bottoms' | 'bling';

const INSPECT_VIEWS: readonly { id: CustomizerFocusPreset; label: string }[] = [
  { id: 'full', label: 'Full Body' },
  { id: 'closeup', label: 'Face & Chain' },
  { id: 'back', label: 'Back / Hood' },
];

const PANEL_TABS: readonly { id: CustomizerTab; label: string }[] = [
  { id: 'face-hair', label: 'Face & Hair' },
  { id: 'streetwear', label: 'Streetwear' },
  { id: 'bottoms', label: 'Bottoms' },
  { id: 'bling', label: 'Bling' },
];

export function CustomizeHUD({
  customization,
  focusPreset,
  onChange,
  onFocusPresetChange,
  onPlayPov,
}: CustomizeHUDProps) {
  const [activeTab, setActiveTab] = useState<CustomizerTab>('face-hair');

  const updateField = <K extends keyof CharacterCustomization>(
    key: K,
    value: CharacterCustomization[K],
  ) => {
    onChange({ ...customization, [key]: value });
  };

  return (
    <aside
      aria-label="Character Customizer"
      data-testid="customize-hud"
      className="pointer-events-auto fixed top-16 bottom-4 left-4 z-20 flex w-[340px] max-w-[calc(100vw-2rem)] flex-col border-l-[3px] border-[#d87c54] bg-[#221b16]/95 text-[#fbf5e8] shadow-[0_18px_48px_rgba(14,10,6,0.56)]"
    >
      {/* Panel Header */}
      <div className="border-b border-[#f5e7d0]/14 px-4 pt-3.5 pb-3">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-[30px] leading-none text-[#fbf5e8]">
            Operative Style
          </h2>
          <span className="font-mono-num text-[10px] tracking-[0.16em] text-[#d9c7ae]">
            3P PREVIEW
          </span>
        </div>

        {/* Camera Inspect Presets */}
        <div className="mt-2.5 grid grid-cols-3 gap-1.5" role="group" aria-label="Camera angle">
          {INSPECT_VIEWS.map((view) => {
            const active = focusPreset === view.id;
            return (
              <button
                key={view.id}
                type="button"
                aria-pressed={active}
                data-testid={`inspect-${view.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onFocusPresetChange(view.id);
                }}
                className={`cursor-pointer border px-2 py-1.5 text-[11px] font-medium tracking-[0.02em] transition-colors ${
                  active
                    ? 'border-[#d87c54] bg-[#d87c54] text-[#fffaf2]'
                    : 'border-[#f5e7d0]/16 bg-[#2f251e] text-[#e7d8c1] hover:border-[#d87c54]/70 hover:text-[#fffaf2]'
                }`}
              >
                {view.label}
              </button>
            );
          })}
        </div>

        {/* Clean 4-Category Tabs (including dedicated Streetwear category!) */}
        <div
          className="mt-2.5 grid grid-cols-4 border border-[#f5e7d0]/14 bg-[#1a1410]"
          role="tablist"
          aria-label="Customization category"
        >
          {PANEL_TABS.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`tab-${tab.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setActiveTab(tab.id);
                }}
                className={`cursor-pointer px-1.5 py-2 text-[10.5px] font-semibold tracking-[0.02em] transition-colors ${
                  selected
                    ? 'border-b-2 border-[#d87c54] bg-[#30241c] text-[#fffaf2]'
                    : 'text-[#baa992] hover:bg-[#261d17] hover:text-[#f1e5d3]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Tab Content */}
      <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3.5">
        {activeTab === 'face-hair' && (
          <>
            {/* Artist Face Archetype */}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-mono-num text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                  Artist Face Style
                </h3>
                <span className="text-[10.5px] text-[#baa992]">
                  {FACE_ARCHETYPE_PRESETS.find((f) => f.id === customization.faceArchetype)?.label}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Artist Face Style">
                {FACE_ARCHETYPE_PRESETS.map((preset) => {
                  const selected = customization.faceArchetype === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`face-${preset.id}`}
                      onClick={() => updateField('faceArchetype', preset.id)}
                      className={`cursor-pointer border px-2.5 py-2 text-left transition-colors ${
                        selected
                          ? 'border-[#d87c54] bg-[#463325] text-[#fffaf2]'
                          : 'border-[#f5e7d0]/14 bg-[#2c221b] text-[#d9c7ae] hover:border-[#d87c54]/60'
                      }`}
                    >
                      <div className="text-[12px] font-semibold leading-tight">{preset.label}</div>
                      <div className="mt-0.5 text-[10px] leading-tight text-[#b9a790]">
                        {preset.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Skin Tone */}
            <section className="border-t border-[#f5e7d0]/12 pt-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-mono-num text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                  Skin Tone
                </h3>
                <span className="text-[11px] text-[#d9c7ae]">
                  {SKIN_TONE_PRESETS.find((s) => s.id === customization.skinTone)?.label}
                </span>
              </div>
              <div className="grid grid-cols-6 gap-2" role="group" aria-label="Skin Tone">
                {SKIN_TONE_PRESETS.map((preset) => {
                  const selected = customization.skinTone === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.label}
                      aria-label={`Skin tone ${preset.label}`}
                      aria-pressed={selected}
                      data-testid={`skin-${preset.id}`}
                      onClick={() => updateField('skinTone', preset.id)}
                      className={`h-8 w-full cursor-pointer border transition-transform ${
                        selected
                          ? 'scale-[1.06] border-[#fffaf2] ring-2 ring-[#d87c54]'
                          : 'border-[#f5e7d0]/25 hover:border-[#f5e7d0]/70'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                  );
                })}
              </div>
            </section>

            {/* Hair Style & Hair Color */}
            <section className="border-t border-[#f5e7d0]/12 pt-3">
              <label
                htmlFor="hair-style-select"
                className="font-mono-num mb-1.5 block text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase"
              >
                Hair Style
              </label>
              <select
                id="hair-style-select"
                data-testid="hair-style-select"
                value={customization.hairStyle}
                onChange={(e) => updateField('hairStyle', e.target.value as HairStyleId)}
                className="w-full cursor-pointer border border-[#f5e7d0]/22 bg-[#2f251e] px-2.5 py-2 text-[12.5px] font-medium text-[#fbf5e8] focus:border-[#d87c54] focus:outline-none"
              >
                {HAIR_STYLE_PRESETS.map((style) => (
                  <option key={style.id} value={style.id} className="bg-[#221b16] text-[#fbf5e8]">
                    {style.label}
                  </option>
                ))}
              </select>

              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-mono-num text-[10px] tracking-[0.14em] text-[#cfc0aa] uppercase">
                    Hair Color
                  </span>
                  <span className="text-[11px] text-[#d9c7ae]">
                    {HAIR_COLOR_PRESETS.find((c) => c.id === customization.hairColor)?.label}
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-2" role="group" aria-label="Hair Color">
                  {HAIR_COLOR_PRESETS.map((preset) => {
                    const selected = customization.hairColor === preset.id;
                    const bgStyle = preset.secondaryHex
                      ? {
                          background: `linear-gradient(135deg, ${preset.hex} 48%, ${preset.secondaryHex} 52%)`,
                        }
                      : { backgroundColor: preset.hex };
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.label}
                        aria-label={`Hair color ${preset.label}`}
                        aria-pressed={selected}
                        data-testid={`hair-color-${preset.id}`}
                        onClick={() => updateField('hairColor', preset.id)}
                        className={`h-7 w-full cursor-pointer border transition-transform ${
                          selected
                            ? 'scale-[1.06] border-[#fffaf2] ring-2 ring-[#d87c54]'
                            : 'border-[#f5e7d0]/25 hover:border-[#f5e7d0]/70'
                        }`}
                        style={bgStyle}
                      />
                    );
                  })}
                </div>
              </div>
            </section>
          </>
        )}

        {activeTab === 'streetwear' && (
          <>
            {/* Streetwear Outerwear: 3 Distinct Styles */}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-mono-num text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                  Streetwear Jackets
                </h3>
                <span className="text-[10.5px] text-[#baa992]">3 Styles</span>
              </div>
              <div className="space-y-1.5" role="group" aria-label="Streetwear Jackets">
                {STREETWEAR_STYLE_PRESETS.map((preset) => {
                  const selected = customization.upperStyle === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`upper-style-${preset.id}`}
                      onClick={() => updateField('upperStyle', preset.id)}
                      className={`flex w-full cursor-pointer items-center justify-between border px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'border-[#d87c54] bg-[#463325] text-[#fffaf2]'
                          : 'border-[#f5e7d0]/14 bg-[#2c221b] text-[#d9c7ae] hover:border-[#d87c54]/60'
                      }`}
                    >
                      <div>
                        <div className="text-[12px] font-semibold leading-tight">{preset.label}</div>
                        <div className="mt-0.5 text-[10px] leading-tight text-[#b9a790]">
                          {preset.subtitle}
                        </div>
                      </div>
                      {selected && (
                        <span className="font-mono-num text-[9.5px] tracking-[0.12em] text-[#f0b38d] uppercase">
                          ON
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Classic Baggy Tops */}
            <section className="border-t border-[#f5e7d0]/12 pt-3">
              <h3 className="font-mono-num mb-2 text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                Baggy Tops
              </h3>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Baggy Tops">
                {CLASSIC_TOP_PRESETS.map((preset) => {
                  const selected = customization.upperStyle === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`upper-style-${preset.id}`}
                      onClick={() => updateField('upperStyle', preset.id)}
                      className={`cursor-pointer border px-2.5 py-2 text-left transition-colors ${
                        selected
                          ? 'border-[#d87c54] bg-[#463325] text-[#fffaf2]'
                          : 'border-[#f5e7d0]/14 bg-[#2c221b] text-[#d9c7ae] hover:border-[#d87c54]/60'
                      }`}
                    >
                      <div className="text-[11.5px] font-semibold leading-tight">{preset.label}</div>
                      <div className="mt-0.5 text-[9.5px] leading-tight text-[#b9a790]">
                        {preset.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Colorway Swatches */}
            <section className="border-t border-[#f5e7d0]/12 pt-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="font-mono-num text-[10px] tracking-[0.14em] text-[#cfc0aa] uppercase">
                  Garment Colorway
                </span>
                <span className="text-[11px] text-[#d9c7ae]">
                  {UPPER_COLOR_PRESETS.find((c) => c.id === customization.upperColor)?.label}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Upper Color">
                {UPPER_COLOR_PRESETS.map((preset) => {
                  const selected = customization.upperColor === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.label}
                      aria-label={`Upper color ${preset.label}`}
                      aria-pressed={selected}
                      data-testid={`upper-color-${preset.id}`}
                      onClick={() => updateField('upperColor', preset.id)}
                      className={`h-7 w-full cursor-pointer border transition-transform ${
                        selected
                          ? 'scale-[1.05] border-[#fffaf2] ring-2 ring-[#d87c54]'
                          : 'border-[#f5e7d0]/25 hover:border-[#f5e7d0]/70'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                  );
                })}
              </div>
            </section>
          </>
        )}

        {activeTab === 'bottoms' && (
          <>
            {/* Lower Garment Style + Color */}
            <section>
              <h3 className="font-mono-num mb-2 text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                Baggy Pants
              </h3>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Lower Garment">
                {LOWER_STYLE_PRESETS.map((preset) => {
                  const selected = customization.lowerStyle === preset.id;
                  const shortLabel =
                    preset.id === 'baggy-jeans'
                      ? 'Baggy Jeans'
                      : preset.id === 'cargo-pants'
                        ? 'Cargos'
                        : 'Sweats';
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.label}
                      aria-pressed={selected}
                      data-testid={`lower-style-${preset.id}`}
                      onClick={() => updateField('lowerStyle', preset.id)}
                      className={`cursor-pointer border px-1.5 py-2 text-[11px] font-medium transition-colors ${
                        selected
                          ? 'border-[#d87c54] bg-[#463325] text-[#fffaf2]'
                          : 'border-[#f5e7d0]/14 bg-[#2c221b] text-[#d9c7ae] hover:border-[#d87c54]/60'
                      }`}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2.5">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-mono-num text-[10px] tracking-[0.14em] text-[#cfc0aa] uppercase">
                    Wash / Fabric
                  </span>
                  <span className="text-[11px] text-[#d9c7ae]">
                    {LOWER_COLOR_PRESETS.find((c) => c.id === customization.lowerColor)?.label}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Lower Color">
                  {LOWER_COLOR_PRESETS.map((preset) => {
                    const selected = customization.lowerColor === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.label}
                        aria-label={`Lower color ${preset.label}`}
                        aria-pressed={selected}
                        data-testid={`lower-color-${preset.id}`}
                        onClick={() => updateField('lowerColor', preset.id)}
                        className={`h-7 w-full cursor-pointer border transition-transform ${
                          selected
                            ? 'scale-[1.05] border-[#fffaf2] ring-2 ring-[#d87c54]'
                            : 'border-[#f5e7d0]/25 hover:border-[#f5e7d0]/70'
                        }`}
                        style={{ backgroundColor: preset.hex }}
                      />
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Footwear */}
            <section className="border-t border-[#f5e7d0]/12 pt-3">
              <h3 className="font-mono-num mb-2 text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                Footwear
              </h3>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Footwear">
                {FOOTWEAR_STYLE_PRESETS.map((preset) => {
                  const selected = customization.footwearStyle === preset.id;
                  const shortLabel =
                    preset.id === 'combat-boots'
                      ? 'Work Boots'
                      : preset.id === 'retro-high-tops'
                        ? 'High-Tops'
                        : 'Runners';
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.label}
                      aria-pressed={selected}
                      data-testid={`footwear-${preset.id}`}
                      onClick={() => updateField('footwearStyle', preset.id)}
                      className={`cursor-pointer border px-1.5 py-2 text-[11px] font-medium transition-colors ${
                        selected
                          ? 'border-[#d87c54] bg-[#463325] text-[#fffaf2]'
                          : 'border-[#f5e7d0]/14 bg-[#2c221b] text-[#d9c7ae] hover:border-[#d87c54]/60'
                      }`}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {activeTab === 'bling' && (
          <>
            {/* Neck Chains */}
            <section>
              <h3 className="font-mono-num mb-2 text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                Neck Chains
              </h3>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Neck Chain">
                {NECKLACE_PRESETS.map((preset) => {
                  const selected = customization.necklace === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`necklace-${preset.id}`}
                      onClick={() => updateField('necklace', preset.id)}
                      className={`cursor-pointer border px-2 py-2 text-[11.5px] font-medium transition-colors ${
                        selected
                          ? 'border-[#d87c54] bg-[#463325] text-[#fffaf2]'
                          : 'border-[#f5e7d0]/14 bg-[#2c221b] text-[#d9c7ae] hover:border-[#d87c54]/60'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Wristwear: Iced Watch & Stacked Bracelets */}
            <section className="border-t border-[#f5e7d0]/12 pt-3">
              <h3 className="font-mono-num mb-2 text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                Watch &amp; Bracelets
              </h3>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Wristwear">
                {BRACELET_PRESETS.map((preset) => {
                  const selected = customization.bracelets === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`bracelets-${preset.id}`}
                      onClick={() => updateField('bracelets', preset.id)}
                      className={`cursor-pointer border px-2 py-2 text-[11.5px] font-medium transition-colors ${
                        selected
                          ? 'border-[#d87c54] bg-[#463325] text-[#fffaf2]'
                          : 'border-[#f5e7d0]/14 bg-[#2c221b] text-[#d9c7ae] hover:border-[#d87c54]/60'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Finger Rings */}
            <section className="border-t border-[#f5e7d0]/12 pt-3">
              <h3 className="font-mono-num mb-2 text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                Iced Finger Rings
              </h3>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Finger Rings">
                {RINGS_PRESETS.map((preset) => {
                  const selected = customization.rings === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`rings-${preset.id}`}
                      onClick={() => updateField('rings', preset.id)}
                      className={`cursor-pointer border px-2 py-2 text-[11px] font-medium transition-colors ${
                        selected
                          ? 'border-[#d87c54] bg-[#463325] text-[#fffaf2]'
                          : 'border-[#f5e7d0]/14 bg-[#2c221b] text-[#d9c7ae] hover:border-[#d87c54]/60'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Eyewear */}
            <section className="border-t border-[#f5e7d0]/12 pt-3">
              <h3 className="font-mono-num mb-2 text-[10.5px] font-semibold tracking-[0.16em] text-[#e8b48c] uppercase">
                Shades &amp; Eyewear
              </h3>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Eyewear">
                {EYEWEAR_PRESETS.map((preset) => {
                  const selected = customization.eyewear === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`eyewear-${preset.id}`}
                      onClick={() => updateField('eyewear', preset.id)}
                      className={`cursor-pointer border px-2 py-2 text-[11px] font-medium transition-colors ${
                        selected
                          ? 'border-[#d87c54] bg-[#463325] text-[#fffaf2]'
                          : 'border-[#f5e7d0]/14 bg-[#2c221b] text-[#d9c7ae] hover:border-[#d87c54]/60'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </div>

      {/* Panel Footer CTA */}
      <div className="border-t border-[#f5e7d0]/14 bg-[#1c1612] px-4 py-3">
        <p className="font-mono-num mb-2 text-[10px] tracking-[0.06em] text-[#b3a28c]">
          Drag right viewport to orbit · Press T for POV
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="reset-style-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              onChange({ ...DEFAULT_CUSTOMIZATION });
            }}
            className="cursor-pointer border border-[#f5e7d0]/18 bg-[#2e241d] px-3 py-2.5 text-[12px] font-medium text-[#e7d8c1] transition-colors hover:border-[#d87c54] hover:text-[#fffaf2]"
          >
            Reset
          </button>
          <button
            type="button"
            data-testid="play-pov-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              onPlayPov();
            }}
            className="flex flex-1 cursor-pointer items-center justify-center gap-2 bg-[#d87c54] px-4 py-2.5 text-[13.5px] font-semibold tracking-[0.03em] text-[#fffaf2] shadow-[0_4px_14px_rgba(20,12,7,0.35)] transition-colors hover:bg-[#e38a62] active:bg-[#c56c46]"
          >
            <span>Play (POV)</span>
            <kbd className="font-mono-num bg-[#221b16]/35 px-1.5 py-0.5 text-[10.5px] font-semibold">
              T
            </kbd>
          </button>
        </div>
      </div>
    </aside>
  );
}
