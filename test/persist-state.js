import _chai from 'isotropic-dev-dependencies/lib/chai.js';
import _Error from 'isotropic-error';
import _later from 'isotropic-later';
import _make from 'isotropic-make';
import _PersistState from '../lib/persist-state.js';
import _State from 'isotropic-state';
import _test from 'node:test';

const _migrations = [{
        migrateFunction: ({
            shade
        }) => ({
            color: shade.toLowerCase(),
            shade: void null
        }),
        propertyNames: [
            'shade'
        ]
    }, {
        migrateFunction: ({
            color = 'green',
            loudness = 50
        }) => ({
            loudness: color === 'red' ?
                10 :
                loudness / 10
        }),
        propertyNames: [
            'color',
            'loudness'
        ]
    }],
    _Settings = _make('Settings', _State, {}, {
        _state: {
            color: {
                initFunction: () => 'green',
                validateFunction: value => [
                    'blue',
                    'green',
                    'red'
                ].includes(value)
            },
            loudness: {
                initFunction: () => 5,
                setFunction: value => Math.min(value, 10)
            }
        }
    }),
    _StudioSettings = _make('StudioSettings', _Settings, {}, {
        _state: {
            name: {
                changeEventName: 'renamed',
                initFunction: () => 'studio'
            }
        }
    }),
    _SynchronousStore = _make('SynchronousStore', _PersistState, {
        change (valueByName) {
            Object.assign(this.storedValueByName, valueByName);
            this._receive(valueByName);
        },
        _initialize ({
            storedValueByName = {}
        } = {}) {
            this.readNames = [];
            this.storedValueByName = storedValueByName;
            this.writtenValues = [];
        },
        _read (propertyNames) {
            this.readNames.push(...propertyNames);

            return this._pickValues({
                filterFunction: propertyName => propertyNames.includes(propertyName),
                valueByName: this.storedValueByName
            });
        },
        _write (valueByName) {
            this.writtenValues.push(valueByName);
            Object.assign(this.storedValueByName, valueByName);
        }
    }),

    _AsynchronousStore = _make('AsynchronousStore', _SynchronousStore, {
        async continue (error) {
            const task = this.tasks.shift();

            if (error) {
                task.reject(error);
            } else {
                task.resolve();
            }

            await _later.soon();
        },
        _initialize () {
            this.tasks = [];
        },
        async _read (propertyNames) {
            await this._wait();

            return Reflect.apply(_SynchronousStore.prototype._read, this, [
                propertyNames
            ]);
        },
        async _wait () {
            const task = Promise.withResolvers();

            this.tasks.push(task);
            await task.promise;
        },
        async _write (valueByName) {
            await this._wait();
            Reflect.apply(_SynchronousStore.prototype._write, this, [
                valueByName
            ]);
        }
    }),
    _BrokenStore = _make('BrokenStore', _PersistState, {
        _initialize () {
            this.errors = [];
            this.on([
                'readError',
                'writeError'
            ], event => {
                const {
                    data: {
                        error: {
                            message
                        },
                        ...data
                    },
                    name
                } = event;

                this.errors.push({
                    ...data,
                    message,
                    name
                });
                event.prevent();
            });
        }
    });

_test.describe('PersistState', () => {
    _test.describe('with a synchronous store', () => {
        _test.it('should read and write values synchronously', () => {
            const persistState = _SynchronousStore();

            _chai.expect(persistState.read('day', 'never')).to.equal('never');
            _chai.expect(persistState.read('day')).to.equal(void null);
            _chai.expect(persistState.write('day', null)).to.equal(persistState);
            _chai.expect(persistState.read('day', 'never')).to.equal(null);
            persistState.write({
                day: 'Monday',
                month: 'May'
            });
            _chai.expect(persistState.read('day')).to.equal('Monday');
            _chai.expect(persistState.read('month')).to.equal('May');
            _chai.expect(persistState.flush()).to.equal(persistState);
        });

        _test.it('should keep the properties of a state', () => {
            const persistState = _SynchronousStore({
                    storedValueByName: {
                        color: 'blue'
                    }
                }),
                settings = _Settings(),

                keptState = persistState.keep({
                    state: settings
                });

            _chai.expect(keptState.loading).to.equal(null);
            _chai.expect(keptState.released).to.equal(false);
            _chai.expect(settings.color).to.equal('blue');
            _chai.expect(settings.loudness).to.equal(5);
            settings.color = 'red';
            _chai.expect(persistState.storedValueByName.color).to.equal('red');
            settings.loudness = 7;
            _chai.expect(persistState.writtenValues).to.deep.equal([{
                color: 'red'
            }, {
                loudness: 7
            }]);
        });

        _test.it('should write a value that it has just read only if the state changed it', () => {
            const persistState = _SynchronousStore({
                    storedValueByName: {
                        color: 'striped',
                        loudness: 30
                    }
                }),
                settings = _Settings();

            persistState.keep({
                state: settings
            });
            _chai.expect(settings.color).to.equal('green');
            _chai.expect(settings.loudness).to.equal(10);
            _chai.expect(persistState.writtenValues).to.deep.equal([{
                loudness: 10
            }]);
        });

        _test.it('should keep inherited properties and properties with a custom change event name', () => {
            const persistState = _SynchronousStore(),
                settings = _StudioSettings();

            persistState.keep({
                state: settings
            });
            _chai.expect(persistState.readNames).to.have.members([
                '_version',
                'color',
                'loudness',
                'name'
            ]);
            settings.name = 'cellar';
            _chai.expect(persistState.storedValueByName.name).to.equal('cellar');
        });

        _test.it('should keep only the specified properties', () => {
            const persistState = _SynchronousStore(),
                settings = _Settings();

            persistState.keep({
                propertyNames: new Set([
                    'color'
                ]),
                state: settings
            });
            settings.set({
                color: 'red',
                loudness: 1
            });
            _chai.expect(persistState.readNames).to.deep.equal([
                '_version',
                'color'
            ]);
            _chai.expect(persistState.storedValueByName).to.deep.equal({
                color: 'red'
            });
        });

        _test.it('should throw an error for an undeclared property', () => {
            const persistState = _SynchronousStore();

            _chai.expect(() => persistState.keep({
                propertyNames: [
                    'smell'
                ],
                state: _Settings()
            })).to.throw('undeclared property');
        });

        _test.it('should ignore other values from the store', () => {
            const settings = _Settings();

            _make('WholeStore', _SynchronousStore, {
                _read () {
                    return this.storedValueByName;
                }
            })({
                storedValueByName: {
                    color: 'blue',
                    smell: 'fresh'
                }
            }).keep({
                state: settings
            });
            _chai.expect(settings.color).to.equal('blue');
        });

        _test.it('should stop when it is released', () => {
            const persistState = _SynchronousStore(),
                settings = _Settings(),

                keptState = persistState.keep({
                    state: settings
                });

            settings.color = 'red';
            _chai.expect(keptState.release()).to.equal(keptState);
            _chai.expect(keptState.released).to.equal(true);
            settings.color = 'blue';
            persistState.change({
                loudness: 1
            });
            _chai.expect(persistState.storedValueByName.color).to.equal('red');
            _chai.expect(settings.loudness).to.equal(5);
            keptState.release();
        });

        _test.it('should stop when it is disposed', () => {
            const persistState = _SynchronousStore(),
                settings = _Settings();

            {
                using keptState = persistState.keep({
                    state: settings
                });

                settings.color = 'red';
                _chai.expect(keptState.released).to.equal(false);
            }

            settings.color = 'blue';
            _chai.expect(persistState.storedValueByName.color).to.equal('red');
        });

        _test.it('should stop when the state is destroyed', () => {
            const other = _Settings(),
                persistState = _SynchronousStore(),
                settings = _Settings(),

                keptState = persistState.keep({
                    state: settings
                });

            other.addDistributor(settings);
            other.color = 'red';
            other.destroy();
            _chai.expect(persistState.storedValueByName).to.deep.equal({});
            _chai.expect(keptState.released).to.equal(false);
            settings.destroy();
            _chai.expect(keptState.released).to.equal(true);
        });

        _test.it('should stop when it is destroyed', () => {
            const persistState = _SynchronousStore(),
                settings = _Settings(),

                keptState = persistState.keep({
                    state: settings
                });

            persistState.destroy();
            _chai.expect(keptState.released).to.equal(true);
            settings.color = 'red';
            _chai.expect(persistState.storedValueByName).to.deep.equal({});
        });

        _test.it('should set values received from the store', () => {
            const persistState = _SynchronousStore(),
                settings = _Settings(),
                studioSettings = _StudioSettings();

            persistState.keep({
                state: settings
            });
            persistState.keep({
                state: studioSettings
            });
            persistState.change({
                color: 'red',
                name: 'cellar'
            });
            _chai.expect(settings.color).to.equal('red');
            _chai.expect(studioSettings.color).to.equal('red');
            _chai.expect(studioSettings.name).to.equal('cellar');
            _chai.expect(persistState.writtenValues).to.deep.equal([]);
        });

        _test.it('should reset a property when its value is removed from the store', () => {
            const persistState = _SynchronousStore({
                    storedValueByName: {
                        color: 'blue',
                        loudness: 2
                    }
                }),
                settings = _Settings();

            persistState.keep({
                state: settings
            });
            persistState.change({
                color: void null,
                loudness: 3
            });
            _chai.expect(settings.color).to.equal('green');
            _chai.expect(settings.loudness).to.equal(3);
            _chai.expect(persistState.writtenValues).to.deep.equal([]);
            _chai.expect(persistState.read('color', 'none')).to.equal('none');
        });

        _test.it('should keep the current value of a property that is not stored', () => {
            const settings = _Settings({
                color: 'red'
            });

            _SynchronousStore({
                storedValueByName: {
                    color: void null
                }
            }).keep({
                state: settings
            });
            _chai.expect(settings.color).to.equal('red');
        });

        _test.it('should publish write events and not write when the write event is prevented', () => {
            const persistState = _SynchronousStore(),
                writtenValues = [];

            persistState.before('write', event => {
                if (Object.hasOwn(event.data.valueByName, 'password')) {
                    event.prevent();
                }
            });
            persistState.after('writeComplete', ({
                data: {
                    valueByName
                }
            }) => {
                writtenValues.push(valueByName);
            });
            persistState.write('password', 'secret').write('name', 'Ann');
            _chai.expect(writtenValues).to.deep.equal([{
                name: 'Ann'
            }]);
            _chai.expect(persistState.storedValueByName).to.deep.equal({
                name: 'Ann'
            });
        });
    });

    _test.describe('with an asynchronous store', () => {
        _test.it('should read and write values asynchronously', async () => {
            const persistState = _AsynchronousStore(),
                writing = persistState.write('day', 'Monday'),

                reading = persistState.read('day', 'never');

            _chai.expect(persistState.tasks.length).to.equal(1);
            await persistState.continue();
            _chai.expect(await writing).to.equal(persistState);
            await persistState.continue();
            _chai.expect(await reading).to.equal('Monday');
        });

        _test.it('should have a promise while the state is loading', async () => {
            const persistState = _AsynchronousStore({
                    storedValueByName: {
                        color: 'blue',
                        loudness: 1
                    }
                }),
                settings = _Settings(),

                keptState = persistState.keep({
                    state: settings
                });

            _chai.expect(keptState.loading).to.be.a('promise');
            _chai.expect(settings.color).to.equal('green');
            await persistState.continue();
            await keptState.loading;
            _chai.expect(keptState.loading).to.equal(null);
            _chai.expect(settings.color).to.equal('blue');
            _chai.expect(settings.loudness).to.equal(1);
            _chai.expect(persistState.tasks.length).to.equal(0);
        });

        _test.it('should not replace a property that changed while loading', async () => {
            const persistState = _AsynchronousStore({
                    storedValueByName: {
                        color: 'blue',
                        loudness: 1
                    }
                }),
                settings = _Settings();

            persistState.keep({
                state: settings
            });
            settings.color = 'red';
            await persistState.continue();
            _chai.expect(settings.color).to.equal('red');
            _chai.expect(settings.loudness).to.equal(1);
            await persistState.continue();
            _chai.expect(persistState.storedValueByName).to.deep.equal({
                color: 'red',
                loudness: 1
            });
        });

        _test.it('should not set the properties of a state that is released while loading', async () => {
            const persistState = _AsynchronousStore({
                    storedValueByName: {
                        color: 'blue'
                    }
                }),
                settings = _Settings();

            persistState.keep({
                state: settings
            }).release();
            await persistState.continue();
            _chai.expect(settings.color).to.equal('green');
        });

        _test.it('should write one at a time and combine the changes in between', async () => {
            const persistState = _AsynchronousStore();

            persistState.write('color', 'red');
            persistState.write('color', 'blue');
            persistState.write('loudness', 1);
            persistState.write('color', 'green');
            _chai.expect(persistState.tasks.length).to.equal(1);

            {
                const flushing = persistState.flush();

                await persistState.continue();
                _chai.expect(persistState.tasks.length).to.equal(1);
                await persistState.continue();
                await flushing;
            }

            _chai.expect(persistState.writtenValues).to.deep.equal([{
                color: 'red'
            }, {
                color: 'green',
                loudness: 1
            }]);
        });

        _test.it('should wait until the store is initialized', async () => {
            const initialization = Promise.withResolvers(),
                persistState = _make('SlowStore', _SynchronousStore, {
                    _initialize () {
                        return initialization.promise;
                    }
                })({
                    storedValueByName: {
                        color: 'blue',
                        loudness: 3
                    }
                }),
                settings = _Settings(),

                keptState = persistState.keep({
                    state: settings
                });

            settings.color = 'red';
            await _later.soon();
            _chai.expect(persistState.readNames).to.deep.equal([]);
            _chai.expect(persistState.writtenValues).to.deep.equal([]);
            initialization.resolve();
            await keptState.loading;
            await persistState.flush();
            _chai.expect(settings.color).to.equal('red');
            _chai.expect(settings.loudness).to.equal(3);
            _chai.expect(persistState.storedValueByName.color).to.equal('red');
            _chai.expect(persistState.flush()).to.equal(persistState);
        });

        _test.it('should write everything after it is destroyed', async () => {
            const persistState = _AsynchronousStore();

            persistState.write('color', 'red');
            persistState.write('color', 'blue');
            persistState.destroy();
            await persistState.continue();
            await persistState.continue();
            _chai.expect(persistState.storedValueByName.color).to.equal('blue');
        });
    });

    _test.describe('migrations', () => {
        _test.it('should migrate stored values once', () => {
            const settings = _Settings(),
                storedValueByName = {
                    loudness: 30,
                    name: 'attic',
                    shade: 'BLUE'
                };

            {
                const persistState = _SynchronousStore({
                    migrations: _migrations,
                    storedValueByName
                });

                persistState.keep({
                    state: settings
                });
                _chai.expect(settings.color).to.equal('blue');
                _chai.expect(settings.loudness).to.equal(3);
                _chai.expect(persistState.read('name')).to.equal('attic');
                _chai.expect(persistState.writtenValues).to.deep.equal([{
                    color: 'blue',
                    loudness: 3,
                    shade: void null,
                    _version: 2
                }]);
                _chai.expect(Object.keys(persistState.writtenValues[0])[0]).to.equal('_version');
            }

            {
                const persistState = _SynchronousStore({
                    migrations: _migrations,
                    storedValueByName
                });

                _chai.expect(persistState.read('loudness')).to.equal(3);
                _chai.expect(persistState.writtenValues).to.deep.equal([]);
            }
        });

        _test.it('should start with the stored version', () => {
            const persistState = _SynchronousStore({
                migrations: _migrations,
                storedValueByName: {
                    color: 'red',
                    shade: 'BLUE',
                    _version: 1
                }
            });

            _chai.expect(persistState.read('loudness')).to.equal(10);
            _chai.expect(persistState.writtenValues).to.deep.equal([{
                loudness: 10,
                _version: 2
            }]);
        });

        _test.it('should store the version with the first change when there is nothing to migrate', () => {
            const persistState = _SynchronousStore({
                    migrations: _migrations
                }),
                publishedValues = [],
                settings = _Settings();

            persistState.after([
                'write',
                'writeComplete'
            ], ({
                data: {
                    valueByName
                }
            }) => {
                publishedValues.push(valueByName);
            });
            persistState.keep({
                state: settings
            });
            _chai.expect(persistState.writtenValues).to.deep.equal([]);
            settings.loudness = 4;
            _chai.expect(persistState.writtenValues).to.deep.equal([{
                loudness: 4,
                _version: 2
            }]);
            _chai.expect(publishedValues).to.deep.equal([{
                loudness: 4
            }, {
                loudness: 4
            }]);
        });

        _test.it('should migrate before the first write', () => {
            const persistState = _SynchronousStore({
                migrations: _migrations,
                storedValueByName: {
                    loudness: 30,
                    shade: 'BLUE'
                }
            });

            persistState.write('loudness', 7);
            _chai.expect(persistState.storedValueByName).to.deep.equal({
                color: 'blue',
                loudness: 7,
                shade: void null,
                _version: 2
            });
        });

        _test.it('should migrate only once with an asynchronous store', async () => {
            const persistState = _AsynchronousStore({
                    migrations: _migrations,
                    storedValueByName: {
                        loudness: 30,
                        shade: 'BLUE'
                    }
                }),
                settings = _Settings(),
                studioSettings = _StudioSettings(),

                keptStates = [
                    settings,
                    studioSettings
                ].map(state => persistState.keep({
                    state
                }));

            settings.loudness = 7;
            _chai.expect(persistState.tasks.length).to.equal(1);
            await persistState.continue();
            _chai.expect(persistState.tasks.length).to.equal(1);
            await persistState.continue();
            _chai.expect(persistState.tasks.length).to.equal(3);
            await persistState.continue();
            await persistState.continue();
            await persistState.continue();
            await Promise.all(keptStates.map(({
                loading
            }) => loading));
            _chai.expect(settings.color).to.equal('blue');
            _chai.expect(settings.loudness).to.equal(7);
            _chai.expect(studioSettings.color).to.equal('blue');
            _chai.expect(persistState.writtenValues).to.deep.equal([{
                color: 'blue',
                loudness: 3,
                shade: void null,
                _version: 2
            }, {
                loudness: 7,
                _version: 2
            }]);
        });

        _test.it('should try again after a temporary error', async () => {
            const errors = [],
                persistState = _AsynchronousStore({
                    migrations: _migrations,
                    storedValueByName: {
                        shade: 'BLUE'
                    }
                });

            persistState.on('readError', event => {
                errors.push(event.data.error);
                event.prevent();
            });

            {
                const reading = persistState.read('color', 'none');

                await persistState.continue(_Error({
                    message: 'offline'
                }));
                _chai.expect(await reading).to.equal('none');
            }

            {
                const reading = persistState.read('color', 'none');

                await persistState.continue();
                await persistState.continue();
                await persistState.continue();
                _chai.expect(await reading).to.equal('blue');
            }

            _chai.expect(errors.map(({
                message
            }) => message)).to.deep.equal([
                'offline'
            ]);
        });

        _test.it('should not change the store when a migration fails', () => {
            const errors = [],
                persistState = _SynchronousStore({
                    migrations: [
                        ..._migrations,
                        {
                            migrateFunction: () => {
                                throw _Error({
                                    message: 'not loud enough'
                                });
                            },
                            propertyNames: [
                                'loudness'
                            ]
                        }
                    ],
                    storedValueByName: {
                        loudness: 30,
                        _version: 1
                    }
                });

            persistState.on([
                'readError',
                'writeError'
            ], event => {
                errors.push({
                    error: event.data.error,
                    name: event.name
                });
                event.prevent();
            });
            _chai.expect(persistState.read('loudness', 5)).to.equal(5);
            persistState.write('loudness', 7);
            _chai.expect(persistState.storedValueByName).to.deep.equal({
                loudness: 30,
                _version: 1
            });
            _chai.expect(errors.map(({
                name
            }) => name)).to.deep.equal([
                'readError',
                'writeError'
            ]);

            for (const {
                error
            } of errors) {
                _chai.expect(error.name).to.equal('MigrationError');
                _chai.expect(error.details).to.deep.equal({
                    storedVersion: 1,
                    version: 3
                });
                _chai.expect(error.error.message).to.equal('not loud enough');
            }
        });

        _test.it('should not use the values of a newer version', () => {
            const errors = [],
                persistState = _SynchronousStore(),
                settings = _Settings();

            persistState.on([
                'readError',
                'writeError'
            ], event => {
                errors.push({
                    details: event.data.error.details,
                    eventName: event.name,
                    name: event.data.error.name
                });
                event.prevent();
            });
            persistState.keep({
                state: settings
            });
            persistState.change({
                _version: 1
            });
            persistState.change({
                color: 'red'
            });
            _chai.expect(settings.color).to.equal('green');
            settings.color = 'blue';
            _chai.expect(persistState.read('color', 'none')).to.equal('none');
            _chai.expect(persistState.storedValueByName).to.deep.equal({
                color: 'red',
                _version: 1
            });
            _chai.expect(errors).to.deep.equal([
                'writeError',
                'readError'
            ].map(eventName => ({
                details: {
                    storedVersion: 1,
                    version: 0
                },
                eventName,
                name: 'VersionError'
            })));
            persistState.change({
                color: void null,
                _version: void null
            });
            _chai.expect(settings.color).to.equal('green');
            settings.color = 'red';
            _chai.expect(persistState.storedValueByName.color).to.equal('red');
            _chai.expect(errors.length).to.equal(2);
        });

        _test.it('should not use the values of a newer version that are already stored', async () => {
            const errorNames = [],
                persistState = _AsynchronousStore({
                    storedValueByName: {
                        color: 'red',
                        _version: 1
                    }
                }),
                settings = _Settings();

            persistState.on([
                'readError',
                'writeError'
            ], event => {
                errorNames.push(event.data.error.name);
                event.prevent();
            });

            {
                const {
                    loading
                } = persistState.keep({
                    state: settings
                });

                await persistState.continue();
                await loading;
            }

            _chai.expect(settings.color).to.equal('green');
            settings.color = 'blue';
            await persistState.continue();
            _chai.expect(persistState.tasks.length).to.equal(0);
            _chai.expect(persistState.storedValueByName.color).to.equal('red');
            _chai.expect(errorNames).to.deep.equal([
                'VersionError',
                'VersionError'
            ]);
        });

        _test.it('should migrate again when the store has an older version', () => {
            const persistState = _SynchronousStore({
                    migrations: _migrations,
                    storedValueByName: {
                        loudness: 3,
                        _version: 2
                    }
                }),
                settings = _Settings();

            persistState.keep({
                state: settings
            });
            persistState.change({
                loudness: 80,
                _version: 1
            });
            _chai.expect(settings.loudness).to.equal(3);
            _chai.expect(persistState.read('loudness')).to.equal(8);
            _chai.expect(persistState.storedValueByName._version).to.equal(2);
        });
    });

    _test.describe('errors', () => {
        _test.it('should have an error without a store', () => {
            const persistState = _BrokenStore();

            _chai.expect(persistState.read('color', 'none')).to.equal('none');
            _chai.expect(persistState.write('color', 'red')).to.equal(persistState);
            _chai.expect(persistState.errors).to.deep.equal([{
                message: 'PersistState has no store. Use a subclass that implements _read and _write',
                name: 'readError',
                propertyNames: [
                    'color'
                ]
            }, {
                message: 'PersistState has no store. Use a subclass that implements _read and _write',
                name: 'writeError',
                valueByName: {
                    color: 'red'
                }
            }]);
        });

        _test.it('should continue after an error', async () => {
            const errorEventNames = [],
                persistState = _AsynchronousStore(),
                settings = _Settings();

            persistState.on([
                'readError',
                'writeError'
            ], event => {
                errorEventNames.push(event.name);
                event.prevent();
            });

            {
                const {
                    loading
                } = persistState.keep({
                    state: settings
                });

                await persistState.continue(_Error({
                    message: 'offline'
                }));
                await loading;
            }

            _chai.expect(settings.color).to.equal('green');
            settings.color = 'red';
            settings.color = 'blue';
            await persistState.continue(_Error({
                message: 'offline'
            }));
            await persistState.continue();
            _chai.expect(errorEventNames).to.deep.equal([
                'readError',
                'writeError'
            ]);
            _chai.expect(persistState.storedValueByName).to.deep.equal({
                color: 'blue'
            });
        });

        _test.it('should throw errors asynchronously by default', async context => {
            const callbackFunctions = [],
                persistState = _AsynchronousStore();

            persistState.write('color', 'red');
            context.mock.method(_later, 'asap', callbackFunction => {
                callbackFunctions.push(callbackFunction);
            });
            await persistState.continue(_Error({
                message: 'offline'
            }));
            persistState.write('color', 'red');
            persistState.destroy();
            await persistState.continue(_Error({
                message: 'offline'
            }));
            _chai.expect(callbackFunctions.length).to.equal(2);

            for (const callbackFunction of callbackFunctions) {
                _chai.expect(callbackFunction).to.throw('PersistState writeError');
            }
        });
    });
});
