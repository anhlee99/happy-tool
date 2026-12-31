// Font files ship with the app (via @fontsource), so renders look the same on
// every machine and work offline. All five families cover Vietnamese.
import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/700.css";
import "@fontsource/be-vietnam-pro/800.css";
import "@fontsource/montserrat/400.css";
import "@fontsource/montserrat/700.css";
import "@fontsource/montserrat/800.css";
import "@fontsource/lora/400.css";
import "@fontsource/lora/700.css";
import "@fontsource/roboto-slab/400.css";
import "@fontsource/roboto-slab/700.css";
import "@fontsource/baloo-2/400.css";
import "@fontsource/baloo-2/700.css";
import "@fontsource/baloo-2/800.css";

/** Characters from every subset a Vietnamese or English video needs, to force those font files to load. */
const SAMPLE = "Aa Ăă Ââ Đđ Êê Ôô Ơơ Ưư ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ 0123456789";

/**
 * Loads the given families before any frame is drawn. Browsers fetch a font
 * file only when text first needs it, which during a render would mean the
 * first frames are drawn in a fallback font.
 */
export async function loadFonts(families: string[]): Promise<void> {
  const requests: Promise<unknown>[] = [];
  for (const family of new Set(families)) {
    for (const weight of [400, 700, 800]) {
      requests.push(document.fonts.load(`${weight} 40px "${family}"`, SAMPLE).catch(() => undefined));
    }
  }
  await Promise.all(requests);
}

export function fontStack(family: string): string {
  return `"${family}", "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif`;
}
