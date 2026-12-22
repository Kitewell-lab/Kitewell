import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { Component } from "react";

export class FeatureBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="section" role="alert">
          <h2><LocalizedMessage id="ui.thisSectionCouldNotLoad" /></h2>
          <p className="muted"><LocalizedMessage id="ui.chooseAnotherSectionOrRetry" /></p>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={() => this.setState({ failed: false })}
          ><LocalizedMessage id="ui.retry" /></button>
        </div>
      );
    }
    return this.props.children;
  }
}
