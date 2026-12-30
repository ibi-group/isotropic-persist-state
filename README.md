# isotropic-persist-state

[![npm version](https://img.shields.io/npm/v/isotropic-persist-state.svg)](https://www.npmjs.com/package/isotropic-persist-state)
[![License](https://img.shields.io/npm/l/isotropic-persist-state.svg)](https://github.com/ibi-group/isotropic-persist-state/blob/main/LICENSE.md)
![](https://img.shields.io/badge/tests-passing-brightgreen.svg)
![](https://img.shields.io/badge/coverage-100%25-brightgreen.svg)

Saves the properties of [isotropic-state](https://www.npmjs.com/package/isotropic-state) objects in a store. The properties are loaded once, and then every change is written. This package is the base class that decides when to read and write. Subclasses decide where.

## Why Use This?

- **One Method Call**: `keep()` loads the properties of a state object and writes every change
- **Any Store**: A subclass only needs to implement `_read` and `_write`
- **Synchronous or Asynchronous**: With a synchronous store, everything happens immediately. With an asynchronous store, the methods return promises
- **Ordered Writes**: Only one write happens at a time. Changes that are made during a write are combined in the next one
- **No Overwritten Changes**: A property that changes while the stored values are loading keeps its new value
- **Migrations**: When the application changes, its stored values are converted
- **Error Events**: Code that changes a property isn't affected by errors in the store

## Implementations

This package doesn't have a store. Use one of these packages or [implement a store](#implementing-a-store):

| Package | Store |
| --- | --- |
| [isotropic-persist-state-file-system](https://www.npmjs.com/package/isotropic-persist-state-file-system) | A JSON file, for Node.js |
| [isotropic-persist-state-local-storage](https://www.npmjs.com/package/isotropic-persist-state-local-storage) | `localStorage`, for browsers |

## Installation

```bash
npm install isotropic-persist-state
```

## Usage

This example uses `isotropic-persist-state-local-storage`. Other stores work the same way with a different configuration.

```javascript
import _make from 'isotropic-make';
import _PersistStateLocalStorage from 'isotropic-persist-state-local-storage';
import _State from 'isotropic-state';

const _Settings = _make('Settings', _State, {}, {
    _state: {
        theme: {
            initFunction: () => 'light'
        },
        volume: {
            initFunction: () => 5
        }
    }
});

{
    const persistState = _PersistStateLocalStorage({
            name: 'my-application'
        }),
        settings = _Settings();

    // Load the stored values
    persistState.keep({
        state: settings
    });

    // This change is written
    settings.theme = 'dark';
}
```

## Keeping a State

`keep()` reads the properties of a state object from the store and sets them. A property that isn't in the store keeps its current value. After that, every change is written.

Stored values are set like any other value, so the `validateFunction` and `setFunction` of a property are used. A stored value that is no longer valid is ignored.

### Property Names

By default, `keep()` includes every state property, even inherited ones. It never includes computed properties. Use `propertyNames` to choose:

```javascript
persistState.keep({
    propertyNames: [
        'theme'
    ],
    state: settings
});
```

Always do this with [isotropic-state-context](https://www.npmjs.com/package/isotropic-state-context) and `isotropic-component` objects. They have state properties like `parent` that can't be stored.

### Loading

`keep()` returns a handle. If the store is asynchronous, the handle's `loading` property is a promise until the stored values are loaded. Otherwise, it's `null`. This works with any store:

```javascript
const keptState = persistState.keep({
    state: settings
});

await keptState.loading;
```

### Releasing

Release the handle to stop writing changes. The stored values aren't deleted.

```javascript
keptState.release();
```

The handle is also disposable:

```javascript
{
    using keptState = persistState.keep({
        state: settings
    });

    // Changes are written here
}

// Changes aren't written here
```

A state object is released automatically when it's destroyed or when the `PersistState` object is destroyed.

## Reading and Writing Values

Use `read` and `write` for anything that isn't a property of a state object:

```javascript
persistState.write('lastVisit', '2026-12-24');

persistState.write({
    lastVisit: '2026-12-24',
    visitCount: 3
});

persistState.read('lastVisit', 'never'); // The second argument is the default value
```

If the store is asynchronous, `read()` returns a promise that resolves with the value, and `write()` returns a promise that resolves when everything is written. Using `await` works in both cases.

Write `undefined` to remove a value from the store. This also happens when a state property changes to `undefined`.

### Waiting for Writes

Wait until everything is written before a process exits:

```javascript
await persistState.flush();
```

## Values That Aren't JSON

Most stores use JSON, so a `Temporal` object, a `Map`, or a `Set` doesn't come back as the same type. Use the `setFunction` of the property to convert it:

```javascript
{
    _state: {
        lastVisit: {
            initFunction: () => null,
            setFunction: value => (
                typeof value === 'string' ?
                    Temporal.Instant.from(value) :
                    value
            )
        }
    }
}
```

## Migrations

When a new version of an application stores something differently, the values that are already stored don't fit any more. Use migrations to convert them:

```javascript
const persistState = _PersistStateLocalStorage({
    migrations: [{
        // `theme` was called `style`
        migrateFunction: ({
            style
        }) => ({
            style: undefined,
            theme: style
        }),
        propertyNames: [
            'style'
        ]
    }, {
        // `volume` was between 0 and 10, and now it's between 0 and 1
        migrateFunction: ({
            volume
        }) => ({
            volume: volume / 10
        }),
        propertyNames: [
            'volume'
        ]
    }],
    name: 'my-application'
});
```

- **propertyNames**: The names of the values that the function needs.
- **migrateFunction**: Receives an object with these values and returns an object with the values to write. `undefined` removes a value. A value that isn't stored is missing, and if none of them are stored, the function isn't called. It can't be asynchronous.

The number of migrations is the version of the stored values. It's stored with them as `_version`, so don't use this name for anything else. Without a stored version, every migration is necessary, so an application can add its first migration at any time.

Only add migrations to the end of the array. Don't change, move, or remove a migration after a release because some users still need it.

The migrations happen before the first value is read or written. If a function throws an error, nothing is changed. Values can't be read or written then, and the error of the `readError` and `writeError` events has the name `MigrationError`.

### Outdated Applications

An old version of an application may find values that a newer version has stored, for example in a browser tab that was opened before an update. The version is checked when values are read and when the store reports a change from somewhere else. After that, the old version doesn't use or overwrite the stored values. The state objects still work. The error has the name `VersionError`, so the application can ask the user to reload the page:

```javascript
persistState.on('writeError', event => {
    if (event.data.error.name === 'VersionError') {
        event.prevent();
        showUpdateMessage();
    }
});
```

## Errors

Methods don't throw errors from the store, and their promises don't reject. Instead, there's a `readError` or `writeError` event. By default, the error is thrown asynchronously, which ends a Node.js process. Prevent the event to handle the error yourself:

```javascript
persistState.on('writeError', event => {
    event.prevent();
    _logger.error({
        error: event.data.error
    }, 'Settings not saved');
});
```

Values that couldn't be written aren't written again automatically. They're in `event.data.valueByName`, so they can be passed to `write()` later. See [Retrying](#retrying) for a store that isn't always available.

## Implementing a Store

Extend the class and implement these methods. Both can return a promise.

- **_read(propertyNames)**: Returns an object with the stored values. A missing or `undefined` value isn't stored. Values that weren't asked for are ignored.
- **_write(valueByName)**: Stores each value in the object. Remove the values that are `undefined`.

If `_write` returns a promise, it isn't called again until the promise is settled. If a subclass has an asynchronous `_initialize` method, `_read` and `_write` aren't called before it's complete.

If a store can detect changes from somewhere else, call `this._receive(valueByName)`. This sets the properties of every state object that keeps them, and it doesn't write them again. A property is reset if its value is `undefined`.

Because of [migrations](#migrations), `_read` and `_write` also get the name `_version`. It's like any other value. If `_receive()` gets a `_version` that belongs to a different version of the application, the values are ignored.

### Synchronous Example

This stores the settings of a user in an SQLite database:

```javascript
import _make from 'isotropic-make';
import _PersistState from 'isotropic-persist-state';
import _sqlite from 'node:sqlite';

const _PersistStateSqlite = _make('PersistStateSqlite', _PersistState, {
    _init (config) {
        const {
            database,
            userId
        } = config;

        database.exec('CREATE TABLE IF NOT EXISTS setting (userId INTEGER, name TEXT, value TEXT, PRIMARY KEY (userId, name)) WITHOUT ROWID');

        this._delete = database.prepare('DELETE FROM setting WHERE userId = ? AND name = ?');
        this._select = database.prepare('SELECT value FROM setting WHERE userId = ? AND name = ?');
        this._upsert = database.prepare('INSERT INTO setting (userId, name, value) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value');
        this._userId = userId;

        return Reflect.apply(_PersistState.prototype._init, this, [
            config
        ]);
    },
    _read (propertyNames) {
        return propertyNames.reduce((valueByName, propertyName) => {
            const row = this._select.get(this._userId, propertyName);

            if (row) {
                valueByName[propertyName] = JSON.parse(row.value);
            }

            return valueByName;
        }, {});
    },
    _write (valueByName) {
        for (const propertyName of Object.keys(valueByName)) {
            const value = JSON.stringify(valueByName[propertyName]);

            if (typeof value === 'undefined') {
                this._delete.run(this._userId, propertyName);
            } else {
                this._upsert.run(this._userId, propertyName, value);
            }
        }
    }
});

{
    const persistState = _PersistStateSqlite({
        database: new _sqlite.DatabaseSync('garden.sqlite'),
        userId: 12
    });

    persistState.keep({
        state: settings
    });
}
```

### Asynchronous Example

This stores the settings on a server:

```javascript
import _make from 'isotropic-make';
import _PersistState from 'isotropic-persist-state';
import _request from 'isotropic-request';

const _PersistStateHttp = _make('PersistStateHttp', _PersistState, {
    _init (config) {
        this._url = config.url;

        return Reflect.apply(_PersistState.prototype._init, this, [
            config
        ]);
    },
    async _read () {
        const {
            result
        } = await _request({
            url: this._url
        });

        return result;
    },
    async _write (valueByName) {
        await _request({
            body: valueByName,
            method: 'PATCH',
            url: this._url
        });
    }
});

{
    const persistState = _PersistStateHttp({
        url: 'https://example.com/api/settings'
    });

    await persistState.keep({
        state: settings
    }).loading;
}
```

### Retrying

[isotropic-request](https://www.npmjs.com/package/isotropic-request) has a `retry` option, so the example above only needs that, with `PATCH` in its `methods`. For other stores, use [isotropic-backoff](https://www.npmjs.com/package/isotropic-backoff) in a subclass. This one is for a file on a network drive:

```javascript
import _Backoff from 'isotropic-backoff';
import _make from 'isotropic-make';
import _PersistStateFileSystem from 'isotropic-persist-state-file-system';

const _PersistStateNetworkDrive = _make('PersistStateNetworkDrive', _PersistStateFileSystem, {
    _read (propertyNames) {
        return _Backoff().run(() => Reflect.apply(_PersistStateFileSystem.prototype._read, this, [
            propertyNames
        ]));
    },
    _write (valueByName) {
        return _Backoff().run(() => Reflect.apply(_PersistStateFileSystem.prototype._write, this, [
            valueByName
        ]));
    }
});
```

Changes that are made in the meantime are combined in the next write. There's a `readError` or `writeError` event only after the last attempt.

## API

### PersistState(config)

- **migrations** (Array, optional): See [Migrations](#migrations). Each one is an object with `migrateFunction` and `propertyNames`.

The rest of the configuration depends on the subclass.

### Methods

- **destroy()**: Releases every state object. Pending changes are still written.
- **flush()**: Returns a promise that resolves when everything is written. Returns the object itself if there is nothing to wait for.
- **keep({ propertyNames, state })**: Loads and writes the properties of a state object. `propertyNames` can be any iterable. Returns a handle.
- **read(propertyName, defaultValue)**: Returns a stored value or a promise that resolves with it.
- **write(propertyName, value)**: Writes a value. Returns the same as `flush()`.
- **write(valueByName)**: Writes several values. Returns the same as `flush()`.

### Handle

- **loading**: A promise that resolves when the stored values are loaded, or `null` if they are.
- **release()**: Stops keeping the state object. Returns the handle.
- **released**: Whether the state object was released.
- **[Symbol.dispose]()**: Calls `release()`.

### Protected Methods

- **_eventError(event)**: The default behavior of `readError` and `writeError`.
- **_read(propertyNames)**, **_receive(valueByName)**, **_write(valueByName)**: See [Implementing a Store](#implementing-a-store).

### Events

| Event | Data | Description |
| --- | --- | --- |
| `readError` | `{ error, propertyNames }` | Values couldn't be read. The properties keep their current values |
| `write` | `{ valueByName }` | Values should be written. Prevent it in the `before` stage to not write them |
| `writeComplete` | `{ valueByName }` | Values were written |
| `writeError` | `{ error, valueByName }` | Values couldn't be written |

## Integration with Other Isotropic Modules

- **isotropic-state**: Supplies the properties and their change events
- **isotropic-initializable**: The base class, supplying events and asynchronous initialization
- **isotropic-error**: Produces structured errors
- **isotropic-backoff**: Retries when a store isn't available. See [Retrying](#retrying)

## Contributing

Please refer to [CONTRIBUTING.md](https://github.com/ibi-group/isotropic-persist-state/blob/main/CONTRIBUTING.md) for information on how to contribute.

## Issues

Please refer to the [issue tracker](https://github.com/ibi-group/isotropic-persist-state/issues).

## License

BSD-3-Clause
