'use strict';

var assert = require('assert');
var libQ = require('kew');
var unirest = require('unirest');
var PluginManager = require('../app/pluginmanager');

var STORE_ENTRY = {
  prettyName: 'Demo Plugin',
  details: 'A demo',
  versions: [{version: '1.1.0', channel: 'stable', variants: [{variant: '//'}]}]
};

describe('plugin details', function () {
  var originalGet = unirest.get;

  afterEach(function () {
    unirest.get = originalGet;
  });

  function versionButton (installedPlugins) {
    var request = {
      headers: function () { return request; },
      timeout: function () { return request; },
      then: function (callback) { callback({status: 200, body: STORE_ENTRY}); }
    };
    unirest.get = function () { return request; };

    var manager = Object.create(PluginManager.prototype);
    manager.logger = {info: function () {}, error: function () {}};
    manager.coreCommand = {
      getI18nString: function (key) { return key; },
      getMyVolumioToken: function () { return libQ.resolve({token: 'token'}); }
    };
    manager.getInstalledPlugins = function () { return libQ.resolve(installedPlugins); };

    return manager.getPluginDetails({name: 'demo', category: 'Music Services'}).then(function (modal) {
      return modal.buttons[0];
    });
  }

  it('installs a version of a plugin that is not on the device', function () {
    return versionButton([{name: 'other', category: 'music_service'}]).then(function (button) {
      assert.strictEqual(button.emit, 'installPlugin');
      assert.deepStrictEqual(Object.keys(button.payload), ['url']);
    });
  });

  it('updates a plugin that is already installed, which an install would refuse', function () {
    return versionButton([{name: 'demo', category: 'music_service'}]).then(function (button) {
      assert.strictEqual(button.emit, 'updatePlugin');
      assert.strictEqual(button.payload.name, 'demo');
      assert.strictEqual(button.payload.category, 'music_service');
      assert.ok(button.payload.url.indexOf('/pluginsv2/download/demo/1.1.0/') !== -1);
    });
  });
});
