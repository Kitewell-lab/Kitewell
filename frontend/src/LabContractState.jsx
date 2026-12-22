import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { shortenAddress } from "./addressFormat";

export default function LabContractState({ labState, publicKey }) {
  return (
    <div className="info-box">
      <span className="eyebrow"><LocalizedMessage id="ui.contractState" /></span>
      <div className="metadata-grid">
        <div>
          <span className="metadata-label"><LocalizedMessage id="ui.labName" /></span>
          <span className="metadata-value">{labState.labName ?? "—"}</span>
        </div>
        <div>
          <span className="metadata-label"><LocalizedMessage id="ui.builderCount" /></span>
          <span className="metadata-value">{labState.builderCount ?? 0}</span>
        </div>
        <div>
          <span className="metadata-label"><LocalizedMessage id="ui.getBuilderYou" /></span>
          <span className="metadata-value">
            {publicKey ? labState.builder ?? "Not registered" : <LocalizedMessage id="ui.connectToCheck" />}
          </span>
        </div>
        <div>
          <span className="metadata-label"><LocalizedMessage id="ui.paused" /></span>
          <span className="metadata-value">
            {labState.paused ? <LocalizedMessage id="ui.yesRegistrationPaused" /> : <LocalizedMessage id="ui.no" />}
          </span>
        </div>
        <div>
          <span className="metadata-label"><LocalizedMessage id="ui.getAdmin" /></span>
          <span className="metadata-value">
            {labState.admin ? shortenAddress(labState.admin) : <LocalizedMessage id="ui.notSet" />}
          </span>
        </div>
      </div>
    </div>
  );
}
