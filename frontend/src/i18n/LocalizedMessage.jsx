import { useLocale } from "./localeContext.js";

export function LocalizedMessage({ id, params }) {
  const { t } = useLocale();
  return t(id, params);
}
