import { useState } from "react";
import { readHideZeroAssetsPreference } from "../../appSupport.jsx";
export function useAssetsState() {
  const [sponsoredTrustlines, setSponsoredTrustlines] = useState([]);
  const [sponsoredTrustlinesLoading, setSponsoredTrustlinesLoading] =
    useState(false);
  const [sponsoredTrustlinesError, setSponsoredTrustlinesError] =
    useState(null);
  const [hideZeroCreditAssets, setHideZeroCreditAssets] = useState(
    readHideZeroAssetsPreference,
  );
  const [claimableBalances, setClaimableBalances] = useState([]);
  const [trustForm, setTrustForm] = useState({
    code: "",
    issuer: "",
    limit: "1000000",
  });
  const [baseReserveInStroops, setBaseReserveInStroops] = useState(null);
  const [reserveError, setReserveError] = useState(null);
  const [reserveSubentryCount, setReserveSubentryCount] = useState("0");
  const [limitChangeForm, setLimitChangeForm] = useState({});
  const [claimableToClaim, setClaimableToClaim] = useState([]);
  return {
    sponsoredTrustlines,
    setSponsoredTrustlines,
    sponsoredTrustlinesLoading,
    setSponsoredTrustlinesLoading,
    sponsoredTrustlinesError,
    setSponsoredTrustlinesError,
    hideZeroCreditAssets,
    setHideZeroCreditAssets,
    claimableBalances,
    setClaimableBalances,
    trustForm,
    setTrustForm,
    baseReserveInStroops,
    setBaseReserveInStroops,
    reserveError,
    setReserveError,
    reserveSubentryCount,
    setReserveSubentryCount,
    limitChangeForm,
    setLimitChangeForm,
    claimableToClaim,
    setClaimableToClaim,
  };
}
