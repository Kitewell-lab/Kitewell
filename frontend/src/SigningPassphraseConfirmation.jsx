import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { useLocale } from "./i18n/localeContext.js";
export default function SigningPassphraseConfirmation({
  network,
  onConfirm,
  onCancel,
}) {
  const { t: localizedText } = useLocale();
  return (
    <div className="info-box info-box--warning" role="dialog" aria-label={localizedText("ui.confirmNetworkPassphrase")}>
      <span className="eyebrow"><LocalizedMessage id="ui.confirmSigningNetwork" /></span>
      <p><LocalizedMessage id="ui.freighterWillBindThisSignatureTo" />{" "}<strong>{network.label}</strong>
        {" "}<LocalizedMessage id="ui.usingTheFullNetworkPassphrase" /></p>
      <code style={{ wordBreak: "break-word" }}>{network.passphrase}</code>
      <div className="section__row" style={{ marginTop: 12 }}>
        <button className="btn btn--primary btn--sm" type="button" onClick={onConfirm}><LocalizedMessage id="ui.confirmPassphraseOpenFreighter" /></button>
        <button className="btn btn--secondary btn--sm" type="button" onClick={onCancel}><LocalizedMessage id="ui.cancel" /></button>
      </div>
    </div>
  );
}
