# Frontend routes and shared state

`App.jsx` renders the header, wallet summary, navigation and routed outlet.
The hash uses a tab's lowercase slug, including `#web-auth`. Unknown hashes
select Wallet. This works under the configured Vite `/kitewell/` base path.

`walletStore.jsx` provides the wallet and network state, account details,
balances, loading state and toast. Use `useWalletField(key)` to read and write
a field; `useWalletSelector(select)` subscribes to a stable value from the
immutable snapshot. Selecting the address does not re-render on a toast update.

`features/<slug>/View.jsx` is the lazy route component. Each has an explicit
list of inputs in the outlet, a route-specific loading state and an error
boundary. The corresponding `state.js` hooks hold the feature's form state
and are composed by `useKitewellModel.jsx` to retain edits across navigation.
Feature-specific actions now live in their corresponding actions.js modules.
The model composes them with the wallet context and retains shared transaction handlers and cross-feature effects. Fee, trades, history, lab and other entry loads run in the routed
views' effects.

To add a tab, register its name in `tabRouting.js`, add its view and state
hook under `features/`, and register the lazy import and required inputs in
`RoutedFeature.jsx`. Reuse existing transaction helpers and add a route test.
