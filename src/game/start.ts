import type Phaser from 'phaser';
import { lookDefs } from '@/content/extras';
import { browserLang, setLang, t } from '@/i18n/i18n';
import { cleanName, ownedLooks, wearable, type Look } from '@/rules/looks';
import { loadSave, writeSave, type Lang } from '@/save/save';
import { overlay } from '@/ui/overlay';
import { applyLook, paintChef } from './look';

/**
 * The way into the game the first time: the language, the chef, the backstory. The wardrobe and the
 * language can be opened again later from the map.
 */

/** Language, then the chef, then the intro scene. */
export function openStart(scene: Phaser.Scene): void {
  pickLanguage(browserLang(), () => openWardrobe(scene, { first: true, onDone: () => scene.scene.start('intro') }));
}

/** The three languages; the choice is saved and used at once. */
export function pickLanguage(current: Lang, then: () => void): void {
  overlay.openLanguage(current, (lang) => {
    const save = loadSave();
    writeSave({ ...save, settings: { ...save.settings, lang } });
    setLang(lang);
    then();
  });
}

/** The chef's colour, hat and name: the free looks and those bought in the shops. */
export function openWardrobe(scene: Phaser.Scene, opts: { first?: boolean; onDone: () => void; onBack?: () => void }): void {
  const save = loadSave();
  const owned = ownedLooks(lookDefs, save.purchases);
  overlay.openWardrobe(
    {
      look: wearable(lookDefs, save.purchases, save.look),
      colors: lookDefs.colors.map((c) => ({ id: c.id, name: t(c.name), swatch: c.swatch, owned: owned.colors.includes(c.id) })),
      hats: lookDefs.hats.map((h) => ({ id: h.id, name: t(h.name), owned: owned.hats.includes(h.id) })),
      first: !!opts.first,
    },
    {
      paint: (look: Look) => paintChef(scene, look).toDataURL(),
      onDone: (look: Look) => {
        const dressed = { ...look, name: cleanName(look.name) };
        writeSave({ ...loadSave(), look: dressed });
        applyLook(scene, dressed);
        opts.onDone();
      },
      onBack: opts.onBack,
    },
  );
}
