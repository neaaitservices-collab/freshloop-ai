'use client';

import type { RecipeFusionResult } from '@/lib/types';
import type { StoreLabelSettingsResponse } from '@/lib/domains/labels/labelSettingsTypes';
import { labelDimensionsMm } from '@/lib/domains/labels/labelPresets';
import { bestBeforeToronto, packedDateToronto } from '@/lib/domains/labels/labelDates';
import { cn } from '@/lib/utils/cn';

const FONT_SCALE = {
  sm: {
    title: 'text-sm',
    price: 'text-2xl',
    body: 'text-[9px]',
    header: 'text-[9px]',
  },
  md: {
    title: 'text-base',
    price: 'text-3xl',
    body: 'text-[10px]',
    header: 'text-[10px]',
  },
  lg: {
    title: 'text-lg',
    price: 'text-4xl',
    body: 'text-[11px]',
    header: 'text-[11px]',
  },
} as const;

export function DeliLabelSurface({
  recipe,
  settings,
  className,
  printStyleId,
}: {
  recipe: RecipeFusionResult;
  settings: StoreLabelSettingsResponse;
  className?: string;
  /** When set, injects @page size for this label (used by the print modal). */
  printStyleId?: string;
}) {
  const packedDate = packedDateToronto();
  const bestBefore = bestBeforeToronto(packedDate);
  const { widthMm, heightMm } = labelDimensionsMm(settings);
  const scale = FONT_SCALE[settings.fontScale];
  const align = settings.textAlign;
  const allergenLine =
    recipe.allergens && recipe.allergens.length > 0
      ? recipe.allergens.join(', ')
      : 'None declared';

  const showLogo =
    settings.logoPosition !== 'none' && settings.logoSignedUrl && settings.logoSignedUrl.length > 0;

  return (
    <>
      {printStyleId ? (
        <style
          id={printStyleId}
          dangerouslySetInnerHTML={{
            __html: `@media print { @page { size: ${widthMm}mm ${heightMm}mm; margin: 4mm; } }`,
          }}
        />
      ) : null}
      <div
        className={cn(
          'deli-label-print-surface rounded-sm border-2 border-black bg-white p-4 font-mono text-black shadow-none',
          className
        )}
        style={{
          width: `${widthMm}mm`,
          minHeight: `${heightMm}mm`,
          textAlign: align,
        }}
        data-print-label
        data-label-width-mm={widthMm}
        data-label-height-mm={heightMm}
      >
        {showLogo ? (
          <div
            className={cn(
              'mb-2 flex',
              settings.logoPosition === 'left' && 'justify-start',
              settings.logoPosition === 'center' && 'justify-center',
              settings.logoPosition === 'right' && 'justify-end'
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={settings.logoSignedUrl!}
              alt=""
              className="max-h-10 max-w-[40%] object-contain"
            />
          </div>
        ) : null}

        <div className="border-b-2 border-black pb-2 text-center">
          <p className={cn('font-black uppercase tracking-[0.2em]', scale.header)}>FreshLoop Deli</p>
          <p className={cn('font-bold uppercase', scale.header)}>Production rescue · grab & go</p>
        </div>

        {settings.showName ? (
          <>
            <h3 className={cn('mt-3 font-black uppercase leading-tight', scale.title)}>{recipe.recipeName}</h3>
            <p className={cn('mt-1 font-bold uppercase text-neutral-700', scale.body)}>{recipe.category}</p>
          </>
        ) : null}

        {settings.showPrice || settings.showUnitPrice ? (
          <div className="mt-4 flex items-end justify-between border-y-2 border-black py-2">
            <div>
              <p className={cn('font-bold uppercase', scale.body)}>Portion</p>
              <p className={cn('font-bold leading-snug', scale.body)}>{recipe.estimatedYield}</p>
              {settings.showUnitPrice ? (
                <p className={cn('mt-1 font-bold', scale.body)}>
                  Unit ${(recipe.targetRetailPrice / 8).toFixed(2)} CAD
                </p>
              ) : null}
            </div>
            <div className={cn('text-right', !settings.showPrice && 'hidden')}>
              <p className={cn('font-bold uppercase', scale.body)}>Price</p>
              <p className={cn('font-black leading-none', scale.price)}>
                ${recipe.targetRetailPrice.toFixed(2)}
              </p>
            </div>
          </div>
        ) : null}

        <div className={cn('mt-3 space-y-2 leading-snug', scale.body)}>
          {settings.showIngredients ? (
            <p>
              <span className="font-black uppercase">Ingredients: </span>
              {recipe.ingredientsUsed.map((i) => i.name).join(', ')}
            </p>
          ) : null}
          {settings.showAllergens ? (
            <p className="border border-black px-2 py-1 font-black uppercase">
              Contains: {allergenLine}
            </p>
          ) : null}
          {settings.showBatch ? (
            <p className="font-bold uppercase">Batch FL-DELI-{recipe.id.slice(0, 6).toUpperCase()}</p>
          ) : null}
          {settings.showMadeOn || settings.showBestBefore ? (
            <p className="text-[9px]">
              {settings.showMadeOn ? `Packed ${packedDate}` : null}
              {settings.showMadeOn && settings.showBestBefore ? ' · ' : null}
              {settings.showBestBefore ? `Best before ${bestBefore}` : null}
              {settings.showMadeOn ? ` · Margin ${recipe.grossMarginPct.toFixed(0)}% · PLU FL-DELI` : null}
            </p>
          ) : null}
        </div>

        {settings.showBarcode ? (
          <div className="mt-3 border-t border-black pt-2 text-center text-[11px] font-black tracking-widest">
            ||| |||| | ||| |||| |
          </div>
        ) : null}
      </div>
    </>
  );
}