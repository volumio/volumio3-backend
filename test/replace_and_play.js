'use strict';

var assert = require('assert');
var libQ = require('kew');
var CoreCommandRouter = require('../app/index');
var CorePlayQueue = require('../app/playqueue');

var noop = function () {};

function setup (unavailableUris, options) {
  var played = [];
  var toasts = [];
  var errors = [];
  var canStartPlayback = !(options && options.playbackFails);

  var router = Object.create(CoreCommandRouter.prototype);
  router.logger = {info: noop, verbose: noop, debug: noop, error: function (m) { errors.push(m); }};
  router.pushConsoleMessage = noop;
  router.volumioPushQueue = function () { return libQ.resolve(); };
  router.getI18nString = function (key) { return key; };
  router.pushToastMessage = function (type, title, message) {
    toasts.push({type: type, title: title, message: message});
  };
  router.pluginManager = {
    getPlugin: function () {
      return {
        explodeUri: function (uri) {
          if (unavailableUris.indexOf(uri) !== -1) {
            return libQ.reject(new Error('failed to get track: got 404'));
          }
          return libQ.resolve([{uri: uri, service: 'tidal', title: uri}]);
        }
      };
    }
  };

  var queue = Object.create(CorePlayQueue.prototype);
  queue.commandRouter = router;
  queue.arrayQueue = [];
  queue.preloadQueue = [];
  queue.cache = {get: noop, set: noop};
  queue.saveQueue = noop;
  queue.stateMachine = {updateTrackBlock: noop};

  router.stateMachine = {
    clearQueue: function () { queue.arrayQueue = []; },
    addQueueItems: function (items, addOptions) { return queue.addQueueItems(items, addOptions); },
    unSetVolatile: noop,
    play: function (index) {
      played.push(index);
      if (!canStartPlayback || index >= queue.arrayQueue.length) {
        return libQ.reject(new Error('cannot play index ' + index));
      }
      return libQ.resolve();
    }
  };

  return {router: router, queue: queue, played: played, toasts: toasts, errors: errors};
}

function playlist (count) {
  var list = [];
  for (var i = 0; i < count; i++) {
    list.push({uri: 'tidal://song/' + i, service: 'tidal', type: 'song', title: 'track ' + i});
  }
  return list;
}

function queuedUris (queue) {
  return queue.arrayQueue.map(function (track) { return track.uri; });
}

describe('replaceAndPlay with a list', function () {
  it('plays the picked track when a track before it cannot be resolved', function () {
    var t = setup(['tidal://song/1']);

    return t.router.replaceAndPlay({list: playlist(6), index: 4}).then(function () {
      assert.deepStrictEqual(t.played, [3]);
      assert.strictEqual(t.queue.arrayQueue[3].uri, 'tidal://song/4');
      assert.deepStrictEqual(queuedUris(t.queue),
        ['tidal://song/0', 'tidal://song/2', 'tidal://song/3', 'tidal://song/4', 'tidal://song/5']);
    });
  });

  it('plays the picked track when it is the last one and a track before it cannot be resolved', function () {
    var t = setup(['tidal://song/1']);

    return t.router.replaceAndPlay({list: playlist(6), index: 5}).then(function () {
      assert.deepStrictEqual(t.played, [4]);
      assert.strictEqual(t.queue.arrayQueue[4].uri, 'tidal://song/5');
    });
  });

  it('plays the first track when it is picked', function () {
    var t = setup([]);

    return t.router.replaceAndPlay({list: playlist(3), index: 0}).then(function () {
      assert.deepStrictEqual(t.played, [0]);
      assert.deepStrictEqual(queuedUris(t.queue), ['tidal://song/0', 'tidal://song/1', 'tidal://song/2']);
      assert.deepStrictEqual(t.toasts, []);
    });
  });

  it('does not play another track, and tells the user, when the picked track cannot be resolved', function () {
    var t = setup(['tidal://song/2']);

    return t.router.replaceAndPlay({list: playlist(5), index: 2}).then(function () {
      assert.deepStrictEqual(t.played, []);
      assert.deepStrictEqual(queuedUris(t.queue),
        ['tidal://song/0', 'tidal://song/1', 'tidal://song/3', 'tidal://song/4']);
      assert.deepStrictEqual(t.toasts, [{type: 'error', title: 'track 2', message: 'COMMON.TRACK_NOT_AVAILABLE'}]);
    });
  });

  it('keeps a track that repeats the one before it', function () {
    var t = setup([]);
    var list = playlist(2).concat(playlist(2)[1]);

    return t.router.replaceAndPlay({list: list, index: 2}).then(function () {
      assert.deepStrictEqual(t.played, [2]);
      assert.deepStrictEqual(queuedUris(t.queue), ['tidal://song/0', 'tidal://song/1', 'tidal://song/1']);
    });
  });

  it('logs a failed playback start instead of leaving it unhandled', function () {
    var t = setup([], {playbackFails: true});

    return t.router.replaceAndPlay({list: playlist(3), index: 1}).then(function () {
      assert.deepStrictEqual(t.played, [1]);
      assert.ok(t.errors.some(function (m) { return m.indexOf('cannot play index 1') !== -1; }),
        'expected the playback error in the log, got ' + JSON.stringify(t.errors));
    });
  });
});
