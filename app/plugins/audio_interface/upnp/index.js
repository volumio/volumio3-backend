'use strict';

var fs = require('fs-extra');
var exec = require('child_process').exec;
var os = require('os');
var ifconfig = require('/volumio/app/plugins/system_controller/network/lib/ifconfig.js');
var libQ = require('kew');
var net = require('net');
var mpdPort = 6599;
var mpdAddress = '0.0.0.0';
var server;
// Define the UpnpInterface class
module.exports = UpnpInterface;

function UpnpInterface (context) {
  var self = this;
  // Save a reference to the parent commandRouter
  self.context = context;
  self.commandRouter = self.context.coreCommand;
  self.logger = self.commandRouter.logger;
}

UpnpInterface.prototype.onVolumioStart = function () {
  var self = this;

  self.context.coreCommand.pushConsoleMessage('[' + Date.now() + '] Starting Upmpd Daemon');
  // If upmpdcli already has a config, this is a Volumio backend restart
  // rather than a fresh boot. Restarting the Volumio backend closes the old
  // MPD proxy connections, and upmpdcli can remain stuck with stale sockets
  // until restarted. Kick off a non-blocking restart so it reconnects to the
  // fresh proxy. On first boot the config is written later by startUpmpdcli().
  if (fs.existsSync('/tmp/upmpdcli.conf')) {
    exec('/usr/bin/sudo /bin/systemctl restart --no-block upmpdcli.service', function (error) {
      if (error) {
        self.logger.error('Cannot restart upmpdcli: ' + error);
      }
    });
  }
  self.startUpmpdcli();

  var boundMethod = self.onPlayerNameChanged.bind(self);
  self.commandRouter.executeOnPlugin('system_controller', 'system', 'registerCallback', boundMethod);

  var localport = 6599;
  var remoteport = 6600;
  var remoteaddr = '127.0.0.1';

  self.server = net.createServer(function (socket) {
    socket.setEncoding('utf8');

    var serviceSocket = new net.Socket();
    // Queue MPD commands per connection. Some commands (addid/clear) are
    // delayed to let Volumio update its state machine; forwarding later
    // commands ahead of them would reorder MPD requests and responses and
    // desynchronize upmpdcli's persistent MPD connection (which caused
    // frozen elapsed time and broken control-point commands).
    var writeQueue = [];
    var writeScheduled = false;

    function flushWriteQueue () {
      if (writeScheduled || writeQueue.length === 0) {
        return;
      }

      var item = writeQueue.shift();
      var writeNow = function () {
        try {
          serviceSocket.write(item.msg);
        } catch (e) {
          console.log('Upnp client error: ' + e);
        }
        writeScheduled = false;
        flushWriteQueue();
      };

      if (item.delay > 0) {
        writeScheduled = true;
        setTimeout(writeNow, item.delay);
      } else {
        writeNow();
      }
    }

    socket.on('data', function (msg) {
      var message = msg.toString();
      var delay = 0;
      var stateMachine = self.commandRouter.stateMachine;

      // console.log('Upnp client: '+message );
      if (message.indexOf('addid') !== -1) {
        // Only switch Volumio into UPnP consume mode and apply the startup
        // delay for a new session. While a session is already active, send
        // addid immediately so appending/queuing tracks from the control
        // point is not slowed down by 500ms per track.
        if (!self.upnpSessionActive || !stateMachine.isConsume || !stateMachine.isUpnp) {
          self.logger.info('Starting UPNP Playback');
          self.prepareUpnpPlayback();
          self.upnpSessionActive = true;
          // Give Volumio time to stop any previous service and enter consume
          // mode before MPD processes the new playlist entry.
          delay = 500;
        }
      } else if (message.indexOf('clear') !== -1) {
        // Mark the session as inactive so the next addid runs
        // prepareUpnpPlayback() and delays again. Delay clear as well so the
        // asynchronous Volumio queue cleanup stays in step with MPD.
        self.upnpSessionActive = false;
        self.clearQueue();
        delay = 300;
      }

      // Keep the original command order: buffering later commands behind a
      // delayed one avoids desynchronizing upmpdcli's MPD response stream.
      writeQueue.push({msg: msg, delay: delay});
      flushWriteQueue();
    });
    socket.on('error', function (error) {
      console.log('Upnp client error: ' + error);
    });

    serviceSocket.connect(parseInt(remoteport), remoteaddr, function () {
    });
    serviceSocket.on('data', function (data) {
      socket.write(data);
    });

    serviceSocket.on('error', function (error) {
      self.logger.error('Upnp client error: ' + error);
    });
  });
  try {
    self.server.listen(localport);
  } catch (e) {
    self.logger.error('Failed listening to UPNP Port: ' + e);
  }

  return libQ.resolve();
};

UpnpInterface.prototype.onPlayerNameChanged = function (playerName) {
  var self = this;

  self.onRestart();
};

UpnpInterface.prototype.getCurrentIP = function () {
  var self = this;
  var defer = libQ.defer();

  var ipAddresses = self.commandRouter.getCurrentIPAddresses();
  ipAddresses.then((result) => {
    if (result.wlan0 && result.wlan0 !== '192.168.211.1') {
      defer.resolve(result.wlan0);
    } else {
      defer.resolve(result.eth0);
    }
  }).fail(function (err) {
    defer.resolve('');
  });

  return defer.promise;
};

UpnpInterface.prototype.onStop = function () {
  var self = this;
  var defer = libQ.defer();

  // Ensure the session flag and periodic state polling are cleaned up when
  // the plugin is stopped.
  self.upnpSessionActive = false;
  self.stopUpnpStatePolling();

  exec('/usr/bin/sudo /bin/systemctl stop upmpdcli.service', function (error, stdout, stderr) {
    if (error) {
      self.logger.error('Cannot kill upmpdcli ' + error);
      defer.reject('');
    } else {
      self.server.close(function () {
        self.server.unref();
        defer.resolve('');
      });
    }
  });

  return defer.promise;
};

UpnpInterface.prototype.onRestart = function () {
  var self = this;

  exec('/usr/bin/sudo /usr/bin/killall upmpdcli', function (error, stdout, stderr) {
    if (error) {
      self.logger.error('Cannot kill upmpdcli ' + error);
    } self.startUpmpdcli();
  });
};

UpnpInterface.prototype.onInstall = function () {
  var self = this;
  // Perform your installation tasks here
};

UpnpInterface.prototype.onUninstall = function () {
  var self = this;
  // Perform your installation tasks here
};

UpnpInterface.prototype.getUIConfig = function () {
  var self = this;
};

UpnpInterface.prototype.setUIConfig = function (data) {
  var self = this;
  // Perform your installation tasks here
};

UpnpInterface.prototype.getConf = function (varName) {
  var self = this;
  // Perform your installation tasks here
};

UpnpInterface.prototype.setConf = function (varName, varValue) {
  var self = this;
  // Perform your installation tasks here
};

// Optional functions exposed for making development easier and more clear
UpnpInterface.prototype.getSystemConf = function (pluginName, varName) {
  var self = this;
  // Perform your installation tasks here
};

UpnpInterface.prototype.setSystemConf = function (pluginName, varName) {
  var self = this;
  // Perform your installation tasks here
};

UpnpInterface.prototype.getAdditionalConf = function () {
  var self = this;
  // Perform your installation tasks here
};

UpnpInterface.prototype.setAdditionalConf = function () {
  var self = this;
  // Perform your installation tasks here
};

UpnpInterface.prototype.capitalize = function () {
  return this.charAt(0).toUpperCase() + this.slice(1);
};

UpnpInterface.prototype.startUpmpdcli = function () {
  var self = this;

  setTimeout(function () {
    var systemController = self.commandRouter.pluginManager.getPlugin('system_controller', 'system');
    var nameraw = systemController.getConf('playerName');
    var name = nameraw.charAt(0).toUpperCase() + nameraw.slice(1);

    var upmpdcliconf = '/tmp/upmpdcli.conf';
    var upmpdcliconftmpl = __dirname + '/upmpdcli.conf.tmpl';
    var namestring = 'friendlyname = ' + name.replace(/-/g, ' ') + os.EOL + 'ohproductroom = ' + name.replace(/-/g, ' ') + os.EOL;
    var ipaddress = self.getCurrentIP();
    ipaddress.then(function (ipaddresspromise) {
      fs.readFile(__dirname + '/presentation.html.tmpl', 'utf8', function (err, data) {
        if (err) {
          return self.logger.log('Error writing Upnp presentation file: ' + err);
        }
        var conf1 = data.replace('{IP-ADDRESS}', ipaddresspromise);

        fs.writeFile('/tmp/presentation.html', conf1, 'utf8', function (err) {
          if (err) {
            self.logger.log('Error writing Upnp presentation file: ' + err);
          }
        });
      });
    });

    fs.outputFile(upmpdcliconf, namestring, function (err) {
      if (err) {
        self.logger.error('Cannot write upnp conf file: ' + err);
      } else {
        fs.appendFile(upmpdcliconf, fs.readFileSync(upmpdcliconftmpl), function (err) {
          if (err) {
            self.logger.error('Cannot write upnp conf file: ' + err);
          }
          upmpdcliexec();
        });
      }
    });

    function upmpdcliexec () {
      exec('/usr/bin/sudo /bin/systemctl start upmpdcli.service', function (error, stdout, stderr) {
        if (error) {
          self.logger.error('Cannot start Upmpdcli: ' + error);
        } else {
          self.logger.info('Upmpdcli Daemon Started');
        }
      });
    }
  }, 10000);
};

UpnpInterface.prototype.prepareUpnpPlayback = function () {
  var self = this;

  self.logger.info('Preparing playback through UPNP');

  // self.commandRouter.volumioStop();
  if (self.commandRouter.stateMachine.isVolatile) {
    self.commandRouter.stateMachine.unSetVolatile();
  }
  if (this.commandRouter.stateMachine.isConsume) {
    self.logger.info('Consume mode');
  }
  var state = self.commandRouter.volumioGetState();
  if (state !== undefined && state.service !== 'mpd') {
    self.commandRouter.volumioStop();
  }

  this.commandRouter.stateMachine.setConsumeUpdateService('mpd', false, true);
  self.startUpnpStatePolling();
};

// MPD only emits events when its state changes (play/pause/stop/seek), not
// continuously. During UPnP playback Volumio has no local playback timer
// updating consumeState.seek, so poll MPD once per second while the UPnP
// consume session is active and push fresh position/duration to clients.
UpnpInterface.prototype.startUpnpStatePolling = function () {
  var self = this;

  if (self.upnpStatePoll) {
    clearInterval(self.upnpStatePoll);
  }

  self.upnpStatePoll = setInterval(function () {
    // Stop polling automatically once UPnP/consume mode is no longer active.
    if (!self.commandRouter.stateMachine.isConsume || !self.commandRouter.stateMachine.isUpnp) {
      clearInterval(self.upnpStatePoll);
      self.upnpStatePoll = null;
      return;
    }

    var mpdPlugin = self.commandRouter.pluginManager.getPlugin('music_service', 'mpd');
    if (mpdPlugin && typeof mpdPlugin.getState === 'function') {
      mpdPlugin.getState()
        .then(function (state) {
          if (state) {
            return self.commandRouter.servicePushState(state, 'mpd');
          }
        })
        .fail(function (err) {
          self.logger.error('Error polling UPnP state: ' + err);
        });
    }
  }, 1000);
};

UpnpInterface.prototype.stopUpnpStatePolling = function () {
  if (this.upnpStatePoll) {
    clearInterval(this.upnpStatePoll);
    this.upnpStatePoll = null;
  }
};

UpnpInterface.prototype.startUpnpPlayback = function () {
  var self = this;

  self.logger.info('Starting playback through UPNP');

  // self.commandRouter.stateMachine.setConsumeUpdateService('mpd');
};

UpnpInterface.prototype.stopUpnpPlayback = function () {
  var self = this;

  self.logger.info('Stopping playback through UPNP');
  // Require the next addid to reinitialise the session, and stop pushing
  // periodic state updates.
  self.upnpSessionActive = false;
  self.stopUpnpStatePolling();
  if (this.commandRouter.stateMachine.isConsume) {
    self.logger.info('Stopping service currently in playback since Volumio is in Consume mode');
    self.commandRouter.volumioStop();
  }
  this.commandRouter.stateMachine.setConsumeUpdateService(undefined);
};

UpnpInterface.prototype.clearQueue = function () {
  var self = this;

  self.logger.info('Clearing queue after UPNP request');
  // The session is ending; stop periodic state polling. A subsequent addid
  // will restart it through prepareUpnpPlayback().
  self.stopUpnpStatePolling();
  if (self.commandRouter.stateMachine.isVolatile) {
    self.commandRouter.stateMachine.unSetVolatile();
  }

  setTimeout(() => {
    this.commandRouter.stateMachine.clearQueue();
  }, 300);
};
