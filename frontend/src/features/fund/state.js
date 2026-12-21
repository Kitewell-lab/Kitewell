import { useState } from "react";
export function useFundState() {
  const [createAccountResult, setCreateAccountResult] = useState(null);
  const [createAccountForm, setCreateAccountForm] = useState({
    destination: "",
    startingBalance: "",
  });
  const [friendbotResult, setFriendbotResult] = useState(null);
  return {
    createAccountResult,
    setCreateAccountResult,
    createAccountForm,
    setCreateAccountForm,
    friendbotResult,
    setFriendbotResult,
  };
}
