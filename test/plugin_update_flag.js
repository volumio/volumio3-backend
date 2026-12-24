'use strict';

var assert = require('assert');
var childProcess = require('child_process');
var libQ = require('kew');

var MODULE_PATH = require.resolve('../app/pluginmanager');

// The module takes execFile and Tail when it loads: give it ones that do nothing.
function loadPluginManager () {
  var tail = require('tail');
  var originalExecFile = childProcess.execFile;
  var originalTail = tail.Tail;
  var cached = require.cache[MODULE_PATH];

  childProcess.execFile = function (file, args, callback) { callback(null, '', ''); };
  tail.Tail = function () { this.on = function () {}; };
  delete require.cache[MODULE_PATH];
  try {
    return require(MODULE_PATH);
  } finally {
    childProcess.execFile = originalExecFile;
    tail.Tail = originalTail;
    delete require.cache[MODULE_PATH];
    if (cached) require.cache[MODULE_PATH] = cached;
  }
}

describe('plugin update', function () {
  function update (enabled) {
    var flags = {'music_service.demo.enabled': enabled};
    var manager = Object.create(loadPluginManager().prototype);
    var pass = function (folder) { return libQ.resolve(folder); };

    manager.logger = {info: function () {}, error: function () {}};
    manager.coreCommand = {getI18nString: function (key) { return key; }};
    manager.config = {
      get: function (key) { return flags[key]; },
      set: function (key, value) { flags[key] = value; }
    };
    manager.getPackageJson = function () { return {name: 'demo', volumio_info: {plugin_type: 'music_service'}}; };
    manager.checkPluginDependencies = function (folder) { return libQ.resolve({success: 'success', folder: folder}); };
    manager.pushMessage = function () {};
    manager.tempCleanup = function () {};
    ['createFolder', 'stopPlugin', 'unzipPackage', 'renameFolder', 'moveToCategory', 'executeInstallationScript']
      .forEach(function (step) { manager[step] = pass; });

    return manager.updatePlugin({url: 'http://localhost/demo.zip', category: 'music_service', name: 'demo'}).then(function () {
      return flags['music_service.demo.enabled'];
    });
  }

  it('leaves a plugin that is off, off', function () {
    return update(false).then(function (enabled) {
      assert.strictEqual(enabled, false);
    });
  });

  it('leaves a plugin that is on, on', function () {
    return update(true).then(function (enabled) {
      assert.strictEqual(enabled, true);
    });
  });
});
