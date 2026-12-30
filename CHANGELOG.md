# isotropic-persist-state Changelog

## 0.1.0 - 2026-12-29

Initial release. The base class for saving the properties of `isotropic-state` objects in a store.

### What it does

`keep()` loads the properties of a state object from a store and then writes every change. This package decides when to read and write. Subclasses decide where, by implementing `_read` and `_write`. `isotropic-persist-state-file-system` and `isotropic-persist-state-local-storage` are two of them.

### Features

- **Synchronous or asynchronous stores.** With a synchronous store, everything happens immediately. With an asynchronous store, the methods return promises.
- **Ordered writes.** Only one write happens at a time. Changes that are made during a write are combined in the next one.
- **No overwritten changes.** A property that changes while the stored values are loading keeps its new value.
- **Migrations.** The `migrations` option converts stored values when an application changes. An outdated application doesn't use or overwrite the values of a newer one.
- **Changes from somewhere else.** A store can call `_receive` to update every state object, for example after a change in another browser tab.
- **Error events.** An error in the store publishes a `readError` or `writeError` event and doesn't affect the code that changed a property.
- **Single values.** `read()` and `write()` work with values that aren't properties of a state object.
- **`using` support** for the handles that `keep()` returns. Disposing a handle stops writing.
- Ships as native ES modules. There is no CommonJS entry point.
- Recommends `node ^26.15.1` / `npm ^11.21.3`.

### Dependencies

`isotropic-error`, `isotropic-initializable`, `isotropic-later`, `isotropic-make`.
