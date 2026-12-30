import _Error from 'isotropic-error';
import _Initializable from 'isotropic-initializable';
import _later from 'isotropic-later';
import _make from 'isotropic-make';

export default _make('PersistState', _Initializable, {
    flush () {
        return this._writePromise ?
            this._writePromise.then(() => this.flush()) :
            this;
    },
    keep ({
        propertyNames,
        state
    }) {
        const keptState = {
                changedPropertyNameSet: null,
                loadPromise: null,
                propertyNames: Array.from(propertyNames ?? state.constructor._statePropertyNameSet),
                receivedValueByName: null,
                state,
                subscription: null
            },

            handle = {
                get loading () {
                    return keptState.loadPromise;
                },
                release: () => {
                    this._release(keptState);

                    return handle;
                },
                get released () {
                    return !keptState.subscription.subscribed;
                },
                [Symbol.dispose] () {
                    this.release();
                }
            };

        keptState.subscription = this._subscribe(keptState);
        this._keptStateSet.add(keptState);
        this._load(keptState);

        return handle;
    },
    read (propertyName, defaultValue) {
        return this._whenAvailable(this._readValues([
            propertyName
        ]), valueByName => (
            Object.hasOwn(valueByName, propertyName) ?
                valueByName[propertyName] :
                defaultValue
        ));
    },
    write (propertyName, value) {
        this._publish('write', {
            valueByName: typeof propertyName === 'object' ?
                propertyName :
                {
                    [propertyName]: value
                }
        });

        return this.flush();
    },
    _destroy (...args) {
        for (const keptState of this._keptStateSet) {
            this._release(keptState);
        }

        Reflect.apply(_Initializable.prototype._destroy, this, args);
    },
    _eventError ({
        data: {
            error
        },
        name
    }) {
        _later.asap(() => {
            throw _Error({
                error,
                message: `PersistState ${name}`
            });
        });
    },
    _eventWrite ({
        data: {
            valueByName
        }
    }) {
        this._waitingValueByName = Object.assign(this._waitingValueByName ?? {}, valueByName);

        if (!this._writePromise) {
            this._writeWaitingValues();
        }
    },
    async _finishWrite ({
        promise,
        valueByName
    }) {
        const eventData = {
            valueByName
        };

        try {
            await promise;
        } catch (error) {
            eventData.error = error;
        }

        this._writePromise = null;

        if (this._waitingValueByName) {
            this._writeWaitingValues();
        }

        this._publishResult(
            'error' in eventData ?
                'writeError' :
                'writeComplete',
            eventData
        );
    },
    _getChangeEventName ({
        propertyName,
        state
    }) {
        const {
            [propertyName]: config
        } = state.constructor._state;

        if (!config) {
            throw _Error({
                details: {
                    propertyName
                },
                message: 'Attempting to keep an undeclared property'
            });
        }

        return config.changeEventName;
    },
    _init (config = {}) {
        this._keptStateSet = new Set();
        this._migratePromise = null;
        this._migrations = config.migrations ?? [];
        this._waitingValueByName = null;
        this._writePromise = null;

        // Without migrations, there's nothing to do before the first access.
        this._hasCurrentVersion = !this._migrations.length;

        return Reflect.apply(_Initializable.prototype._init, this, [
            config
        ]);
    },
    _isPromise (value) {
        return typeof value?.then === 'function';
    },
    _load (keptState) {
        const result = this._readValues(keptState.propertyNames);

        if (this._isPromise(result)) {
            keptState.changedPropertyNameSet = new Set();
            keptState.loadPromise = result.then(valueByName => {
                keptState.loadPromise = null;

                if (this._keptStateSet.has(keptState)) {
                    this._setValues({
                        keptState,
                        valueByName: this._pickValues({
                            filterFunction: propertyName => !keptState.changedPropertyNameSet.has(propertyName),
                            valueByName
                        })
                    });
                }
            });
        } else {
            this._setValues({
                keptState,
                valueByName: result
            });
        }
    },
    // Returns a promise only if there's something to wait for. A failure isn't remembered, so the next access tries again.
    _migrate () {
        if (!this._hasCurrentVersion && !this._migratePromise) {
            const result = this._whenAvailable(this._readCurrentValues(this._migrations.flatMap(({
                propertyNames
            }) => propertyNames)), valueByName => {
                const changedValueByName = this._migrateValues(valueByName);

                return this._whenAvailable(Object.keys(changedValueByName).length && this._writeValues(changedValueByName), () => {
                    this._hasCurrentVersion = true;
                });
            });

            if (this._isPromise(result)) {
                this._migratePromise = Promise.resolve(result).finally(() => {
                    this._migratePromise = null;
                });
            }
        }

        return this._migratePromise;
    },
    _migrateValues ({
        _version: storedVersion = 0,
        ...valueByName
    }) {
        return this._migrations.slice(storedVersion).reduce((changedValueByName, {
            migrateFunction,
            propertyNames
        }, index) => {
            const oldValueByName = this._pickStoredValues({
                propertyNames,
                valueByName: {
                    ...valueByName,
                    ...changedValueByName
                }
            });

            if (Object.keys(oldValueByName).length) {
                try {
                    Object.assign(changedValueByName, migrateFunction(oldValueByName));
                } catch (error) {
                    throw _Error({
                        details: {
                            storedVersion,
                            version: storedVersion + index + 1
                        },
                        error,
                        message: 'The stored values could not be migrated',
                        name: 'MigrationError'
                    });
                }
            }

            return changedValueByName;
        }, {});
    },
    _pickStoredValues ({
        propertyNames,
        valueByName
    }) {
        return this._pickValues({
            filterFunction: propertyName => propertyNames.includes(propertyName) && typeof valueByName[propertyName] !== 'undefined',
            valueByName
        });
    },
    _pickValues ({
        filterFunction,
        valueByName
    }) {
        return Object.keys(valueByName).reduce((pickedValueByName, propertyName) => {
            if (filterFunction(propertyName)) {
                pickedValueByName[propertyName] = valueByName[propertyName];
            }

            return pickedValueByName;
        }, {});
    },
    _publishResult (name, data) {
        if (!this._destroyed) {
            this._publish(name, data);
        } else if ('error' in data) {
            this._eventError({
                data,
                name
            });
        }
    },
    _read () {
        throw _Error({
            message: 'PersistState has no store. Use a subclass that implements _read and _write'
        });
    },
    // Reads the version together with the values, so values of a newer version are never used.
    _readCurrentValues (propertyNames) {
        return this._whenAvailable(this._read(Array.from(new Set([
            '_version',
            ...propertyNames
        ]))), valueByName => {
            const {
                    _version: storedVersion = 0
                } = valueByName,
                version = this._migrations.length;

            if (storedVersion > version) {
                this._hasCurrentVersion = false;

                throw _Error({
                    details: {
                        storedVersion,
                        version
                    },
                    message: 'The stored values belong to a newer version',
                    name: 'VersionError'
                });
            }

            return valueByName;
        });
    },
    _readValues (propertyNames) {
        const handleError = error => {
            this._publishResult('readError', {
                error,
                propertyNames
            });

            return {};
        };

        return this._whenAvailable(this.flush(), () => {
            try {
                const result = this._whenInitialized(() => this._whenAvailable(this._migrate(), () => this._whenAvailable(this._readCurrentValues(propertyNames), valueByName => this._pickStoredValues({
                    propertyNames,
                    valueByName
                }))));

                return this._isPromise(result) ?
                    result.then(null, handleError) :
                    result;
            } catch (error) {
                return handleError(error);
            }
        });
    },
    _receive (valueByName) {
        if (Object.hasOwn(valueByName, '_version')) {
            this._hasCurrentVersion = (valueByName._version ?? 0) === this._migrations.length;
        }

        if (this._hasCurrentVersion) {
            for (const keptState of this._keptStateSet) {
                this._setValues({
                    keptState,
                    valueByName
                });
            }
        }
    },
    _release (keptState) {
        keptState.subscription.unsubscribe();
        this._keptStateSet.delete(keptState);
    },
    _setValues ({
        keptState,
        valueByName
    }) {
        valueByName = this._pickValues({
            filterFunction: propertyName => keptState.propertyNames.includes(propertyName),
            valueByName
        });
        keptState.receivedValueByName = valueByName;

        try {
            keptState.state.set(this._pickStoredValues({
                propertyNames: keptState.propertyNames,
                valueByName
            }));
            keptState.state.reset(Object.keys(valueByName).filter(propertyName => typeof valueByName[propertyName] === 'undefined'));
        } finally {
            keptState.receivedValueByName = null;
        }
    },
    _subscribe (keptState) {
        const {
                propertyNames,
                state
            } = keptState,
            filterFunction = ({
                publisher
            }) => publisher === state;

        return state.bulkSubscribe([{
            callbackFunction: ({
                data: {
                    newValue,
                    propertyName
                }
            }) => {
                this._writeChange({
                    keptState,
                    newValue,
                    propertyName
                });
            },
            eventName: propertyNames.map(propertyName => this._getChangeEventName({
                propertyName,
                state
            })),
            filterFunction,
            stageName: 'after'
        }, {
            callbackFunction: () => {
                this._release(keptState);
            },
            eventName: 'destroy',
            filterFunction,
            stageName: 'on'
        }]);
    },
    _whenAvailable (value, callbackFunction) {
        return this._isPromise(value) ?
            value.then(callbackFunction) :
            callbackFunction(value);
    },
    _whenInitialized (callbackFunction) {
        return this.initializing ?
            this.untilInitialized().then(callbackFunction) :
            callbackFunction();
    },
    _write () {
        throw _Error({
            message: 'PersistState has no store. Use a subclass that implements _read and _write'
        });
    },
    _writeChange ({
        keptState: {
            changedPropertyNameSet,
            loadPromise,
            receivedValueByName
        },
        newValue,
        propertyName
    }) {
        if (loadPromise) {
            changedPropertyNameSet.add(propertyName);
        }

        // A received value is written only if the state changed it. A received removal has reset the property.
        if (!receivedValueByName || !Object.hasOwn(receivedValueByName, propertyName) || ![
            newValue,
            void null
        ].includes(receivedValueByName[propertyName])) {
            this.write(propertyName, newValue);
        }
    },
    _writeValues (valueByName) {
        return this._write(
            this._migrations.length ?
                {
                    // The version is first, so an outdated application stops before it receives the values.
                    _version: this._migrations.length,
                    ...valueByName
                } :
                valueByName
        );
    },
    _writeWaitingValues () {
        const valueByName = this._waitingValueByName;

        this._waitingValueByName = null;

        try {
            const promise = this._whenInitialized(() => this._whenAvailable(this._migrate(), () => this._writeValues(valueByName)));

            if (this._isPromise(promise)) {
                this._writePromise = this._finishWrite({
                    promise,
                    valueByName
                });

                return;
            }
        } catch (error) {
            this._publishResult('writeError', {
                error,
                valueByName
            });

            return;
        }

        this._publishResult('writeComplete', {
            valueByName
        });
    }
}, {
    _pubsub: {
        readError: {
            completeFunction: '_eventError'
        },
        write: {
            completeFunction: '_eventWrite'
        },
        writeComplete: {},
        writeError: {
            completeFunction: '_eventError'
        }
    }
});
