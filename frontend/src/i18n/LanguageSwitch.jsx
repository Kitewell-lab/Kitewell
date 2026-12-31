import { LOCALES } from "./core.js";
import { useLocale } from "./localeContext.js";

/** Language selector. Each option is named in its own language. */
export function LanguageSwitch() {
  const { locale, setLocale, t } = useLocale();
  return (
    <label className="language-switch">
      <span>{t("shell.language")}</span>{" "}
      <select value={locale} onChange={(event) => setLocale(event.target.value)}>
        {Object.entries(LOCALES).map(([id, { name }]) => (
          <option key={id} value={id} lang={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
