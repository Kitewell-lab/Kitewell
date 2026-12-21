import { useState } from "react";
export function useMuxedState() {
  const [muxedBuildForm, setMuxedBuildForm] = useState({
    gAddress: "",
    id: "",
  });
  const [muxedBuildResult, setMuxedBuildResult] = useState(null);
  const [muxedSplitForm, setMuxedSplitForm] = useState({
    mAddress: "",
  });
  const [muxedSplitResult, setMuxedSplitResult] = useState(null);
  const [muxedError, setMuxedError] = useState(null);
  return {
    muxedBuildForm,
    setMuxedBuildForm,
    muxedBuildResult,
    setMuxedBuildResult,
    muxedSplitForm,
    setMuxedSplitForm,
    muxedSplitResult,
    setMuxedSplitResult,
    muxedError,
    setMuxedError,
  };
}
