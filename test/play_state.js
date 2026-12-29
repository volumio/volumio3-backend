'use strict';

var assert = require('assert');
var libQ = require('kew');
var CoreStateMachine = require('../app/statemachine');

function newStateMachine () {
  var pushed = [];
  var noop = function () {};
  var stateMachine = new CoreStateMachine({
    logger: {info: noop, verbose: noop, error: noop},
    pushConsoleMessage: noop,
    pushDebugConsoleMessage: noop,
    pushErrorConsoleMessage: noop,
    initPlayerControls: noop,
    executeOnPlugin: noop,
    volumioretrievevolume: noop,
    emitFavourites: noop,
    playListManager: {listFavourites: function () { return libQ.resolve({navigation: {lists: [{items: []}]}}); }},
    volumioPushState: function (state) {
      pushed.push(state);
      return libQ.resolve();
    }
  });
  stateMachine.playQueue.arrayQueue = [{service: 'mpd', uri: 'music-library/USB/track.flac', name: 'Track', duration: 90}];
  stateMachine.currentStatus = 'stop';
  return {stateMachine: stateMachine, pushed: pushed};
}

function mpdPlays (fields) {
  return Object.assign({
    status: 'play',
    position: 0,
    seek: 1215,
    duration: 90,
    samplerate: '44.1 kHz',
    bitdepth: '16 bit',
    channels: 2,
    title: 'Track',
    uri: 'USB/track.flac',
    trackType: 'flac'
  }, fields);
}

function last (list) {
  return list[list.length - 1];
}

describe('state of a track that starts to play', function () {
  it('is complete and announced when the service sends a single update', function () {
    var setup = newStateMachine();

    setup.stateMachine.syncState(mpdPlays(), 'mpd');

    var state = setup.stateMachine.getState();
    assert.strictEqual(state.status, 'play');
    assert.strictEqual(state.samplerate, '44.1 kHz');
    assert.strictEqual(state.bitdepth, '16 bit');
    assert.strictEqual(state.channels, 2);
    assert.ok(setup.pushed.length > 0, 'no state was announced');
    assert.strictEqual(last(setup.pushed).status, 'play');
    assert.strictEqual(last(setup.pushed).samplerate, '44.1 kHz');
  });

  it('takes the audio format from a later update when the first one has none', function () {
    var setup = newStateMachine();

    setup.stateMachine.syncState(mpdPlays({seek: 0, duration: null, samplerate: null, bitdepth: null, channels: null}), 'mpd');
    assert.strictEqual(setup.stateMachine.getState().duration, 90, 'the duration of the queue is kept');

    setup.stateMachine.syncState(mpdPlays(), 'mpd');

    var state = setup.stateMachine.getState();
    assert.strictEqual(state.samplerate, '44.1 kHz');
    assert.strictEqual(state.bitdepth, '16 bit');
    assert.strictEqual(state.channels, 2);
  });

  it('is announced from a single update in consume mode too', function () {
    var setup = newStateMachine();
    setup.stateMachine.setConsumeUpdateService('mpd');

    setup.stateMachine.syncState(mpdPlays({title: 'Streamed'}), 'mpd');

    assert.ok(setup.pushed.length > 0, 'no state was announced');
    assert.strictEqual(last(setup.pushed).status, 'play');
    assert.strictEqual(last(setup.pushed).title, 'Streamed');
    assert.strictEqual(last(setup.pushed).samplerate, '44.1 kHz');
  });
});
