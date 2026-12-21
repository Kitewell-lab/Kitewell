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
          <h2>This section could not load</h2>
          <p className="muted">Choose another section or retry.</p>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={() => this.setState({ failed: false })}
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
