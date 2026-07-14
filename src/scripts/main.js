const SPECIAL_CHARS = '^$&+?.()|{}[]/'.split('');
const browser = chrome;

const localStorage = new Proxy(window.localStorage, {
  get(target, prop) {
    if (prop === 'getItem') {
      return (key) => target.getItem(key);
    }
    if (prop === 'setItem') {
      return (key, value) => {
        target.setItem(key, String(value));
        void chrome.storage.local.set({[key]: String(value)});
      };
    }
    if (prop === 'removeItem') {
      return (key) => {
        target.removeItem(key);
        void chrome.storage.local.remove(key);
      };
    }
    const value = target[prop];
    return typeof value === 'function' ? value.bind(target) : value;
  },
  set(target, prop, value) {
    target.setItem(prop, String(value));
    void chrome.storage.local.set({[prop]: String(value)});
    return true;
  },
  deleteProperty(target, prop) {
    target.removeItem(prop);
    void chrome.storage.local.remove(prop);
    return true;
  }
});
const modHeader = angular.module('modheader-popup', ['ngMaterial']);
modHeader.config(['$compileProvider', '$qProvider', function ($compileProvider, $qProvider) {
  $compileProvider.debugInfoEnabled(false);
  $qProvider.errorOnUnhandledRejections(false);
}]);

function fixProfile(profile) {
  if (profile.filters) {
    for (let filter of profile.filters) {
      if (filter.urlPattern) {
        const urlPattern = filter.urlPattern;
        const joiner = [];
        for (let i = 0; i < urlPattern.length; ++i) {
          let c = urlPattern.charAt(i);
          if (SPECIAL_CHARS.indexOf(c) >= 0) {
            c = '\\' + c;
          } else if (c == '\\') {
            c = '\\\\';
          } else if (c == '*') {
            c = '.*';
          }
          joiner.push(c);
        }
        delete filter.urlPattern;
        filter.urlRegex = joiner.join('');
      }
    }
  }
}

modHeader.factory('dataSource', function($mdToast) {
  var dataSource = {};

  var isExistingProfileTitle_ = function(title) {
    for (var i = 0; i < dataSource.profiles.length; ++i) {
      if (dataSource.profiles[i].title == title) {
        return true;
      }
    }
    return false;
  };

  dataSource.addFilter = function(filters) {
    let urlRegex = '';
    if (localStorage.currentTabUrl) {
      const parser = document.createElement('a');
      parser.href = localStorage.currentTabUrl;
      urlRegex = parser.origin + '/.*';
    }
    filters.push({
      enabled: true,
      type: 'urls',
      urlRegex: urlRegex
    });
  };

  dataSource.addHeader = function(headers) {
    headers.push({
      enabled: true,
      name: '',
      value: '',
      comment: ''
    });
  };

  dataSource.addCookie = function(cookies) {
    cookies.push({
      enabled: true,
      name: '',
      value: '',
      comment: ''
    });
  };

  dataSource.removeCookie = function(cookies, cookie) {
    cookies.splice(cookies.indexOf(cookie), 1);
  };

  dataSource.removeFilter = function(filters, filter) {
    filters.splice(filters.indexOf(filter), 1);
  };

  dataSource.addRedirect = function(redirects) {
    redirects.push({
      enabled: true,
      fromRegex: '',
      toUrl: ''
    });
  };

  dataSource.removeRedirect = function(redirects, redirect) {
    redirects.splice(redirects.indexOf(redirect), 1);
  };

  dataSource.removeHeader = function(headers, header) {
    headers.splice(headers.indexOf(header), 1);
  };

  dataSource.pause = function() {
    dataSource.isPaused = true;
    localStorage.isPaused = true;
    $mdToast.show(
      $mdToast.simple()
        .content('ModHeader paused')
        .position('bottom')
        .hideDelay(1000)
    ).catch(angular.noop);
  };

  dataSource.play = function() {
    dataSource.isPaused = false;
    localStorage.removeItem('isPaused');
    $mdToast.show(
      $mdToast.simple()
        .content('ModHeader unpaused')
        .position('bottom')
        .hideDelay(1000)
    ).catch(angular.noop);
  };

  dataSource.lockToTab = function() {
    dataSource.lockedTabId = localStorage.activeTabId;
    localStorage.lockedTabId = dataSource.lockedTabId;
    $mdToast.show(
      $mdToast.simple()
        .content('Restricted ModHeader to the current tab')
        .position('bottom')
        .hideDelay(1000)
    ).catch(angular.noop);
  };

  dataSource.unlockAllTab = function() {
    dataSource.lockedTabId = null;
    localStorage.removeItem('lockedTabId');
    $mdToast.show(
      $mdToast.simple()
        .content('Applying ModHeader to all tabs')
        .position('bottom')
        .hideDelay(1000)
    ).catch(angular.noop);
  };

  dataSource.hasDuplicateHeaderName = function(headers, name) {
    for (var i = 0; i < headers.length; ++i) {
      var header = headers[i];
      if (header.enabled && header.name == name) {
        return true;
      }
    }
    return false;
  };

  dataSource.createProfile = function() {
    let index = 1;
    while (isExistingProfileTitle_('Profile ' + index)) {
      ++index;
    }
    const profile = {
        title: 'Profile ' + index,
        hideComment: true,
        headers: [],
        respHeaders: [],
        cookies: [],
        filters: [],
        redirects: [],
        appendMode: '',
        cookieMode: 'append'
    };
    return profile;
  };

  dataSource.normalizeProfile = function(profile, index) {
    if (!profile.title) {
      profile.title = 'Profile ' + (index + 1);
    }
    if (!profile.headers) {
      profile.headers = [];
    }
    if (!profile.respHeaders) {
      profile.respHeaders = [];
    }
    if (!profile.cookies) {
      profile.cookies = [];
    }
    if (!profile.filters) {
      profile.filters = [];
    }
    if (!profile.redirects) {
      profile.redirects = [];
    }
    if (!profile.appendMode) {
      profile.appendMode = '';
    }
    if (!profile.cookieMode) {
      profile.cookieMode = 'append';
    }
  };

  dataSource.loadFromStorage = function() {
    if (localStorage.profiles) {
      dataSource.profiles = angular.fromJson(localStorage.profiles);
      for (let profile of dataSource.profiles) {
        fixProfile(profile);
      }
    } else {
      dataSource.profiles = [];
    }
    if (dataSource.profiles.length == 0) {
      dataSource.profiles.push(dataSource.createProfile());
    }
    angular.forEach(dataSource.profiles, function(profile, index) {
      dataSource.normalizeProfile(profile, index);
    });
    if (localStorage.selectedProfile) {
      const selectedIndex = Number(localStorage.selectedProfile);
      dataSource.selectedProfile = dataSource.profiles[selectedIndex];
    }
    if (!dataSource.selectedProfile) {
      dataSource.selectedProfile = dataSource.profiles[0];
    }
    dataSource.isPaused = !!localStorage.isPaused;
    dataSource.lockedTabId = localStorage.lockedTabId || null;
  };

  dataSource.predicate = '';
  dataSource.reverse = false;
  dataSource.loadFromStorage();
  dataSource.save = function() {
    var serializedProfiles = angular.toJson(dataSource.profiles);
    var selectedProfileIndex = dataSource.profiles.indexOf(dataSource.selectedProfile);
    localStorage.profiles = serializedProfiles;
    localStorage.selectedProfile = selectedProfileIndex;
    void browser.runtime.sendMessage({type: 'refreshProfile'}).catch(function() {});
  };
  return dataSource;
});

modHeader.factory('profileService', function(
    $timeout, $mdSidenav, $mdUtil, $mdDialog, $mdToast, dataSource) {
  var profileService = {};
  
  var closeOptionsPanel_ = function() {
    $mdSidenav('left').close().catch(angular.noop);
  };

  var updateSelectedProfile_ = function() {
   $timeout(function() {
      dataSource.selectedProfile = dataSource.profiles[dataSource.profiles.length - 1];
    }, 1);
  };

  profileService.selectProfile = function(profile) {
    dataSource.selectedProfile = profile;
    closeOptionsPanel_();
  };

  profileService.addProfile = function() {
    dataSource.profiles.push(dataSource.createProfile());
    updateSelectedProfile_();
    closeOptionsPanel_();
  };

  profileService.cloneProfile = function(profile) {
    var newProfile = angular.copy(profile);
    newProfile.title = 'Copy of ' + newProfile.title;
    dataSource.profiles.push(newProfile);
    updateSelectedProfile_();
  };

  profileService.deleteProfile = function(profile) {
    dataSource.profiles.splice(dataSource.profiles.indexOf(profile), 1);
    if (dataSource.profiles.length == 0) {
      profileService.addProfile();
    } else {
      updateSelectedProfile_();
    }
  };

  profileService.exportProfile = function(event, profile) {
    var parentEl = angular.element(document.body);
    $mdDialog.show({
      parent: parentEl,
      targetEvent: event,
      focusOnOpen: false,
      templateUrl: 'exportdialog.tmpl.html',
      locals: {
        title: profile.title,
        profile: angular.toJson(profile)
      },
      controller: DialogController_
    }).catch(angular.noop);
    function DialogController_($scope, $mdDialog, $mdToast, title, profile) {
      $scope.title = title;
      $scope.profile = profile;

      $scope.copy = function() {
        document.getElementById('exportedProfile').select();
        document.execCommand('copy');
        $mdToast.show(
          $mdToast.simple()
            .content('Copied to clipboard!')
            .position('top')
            .hideDelay(1000)
        ).catch(angular.noop);
      };

      $scope.closeDialog = function() {
        $mdDialog.hide();
      };
    }
  };

  profileService.importProfile = function(event, profile) {
    var parentEl = angular.element(document.body);
    $mdDialog.show({
      parent: parentEl,
      targetEvent: event,
      focusOnOpen: false,
      templateUrl: 'importdialog.tmpl.html',
      locals: {
        profile: profile
      },
      controller: DialogController_
    }).then(function(importProfile) {
      try {
        angular.copy(angular.fromJson(importProfile), profile);
        fixProfile(profile);
        $mdToast.show(
          $mdToast.simple()
            .content('Profile successfully import')
            .position('top')
            .hideDelay(1000)
        ).catch(angular.noop);
      } catch (e) {
        $mdToast.show(
          $mdToast.simple()
            .content('Failed to import profile')
            .position('top')
            .hideDelay(1000)
        ).catch(angular.noop);
      }
    }).catch(angular.noop);
    function DialogController_($scope, $mdDialog, profile) {
      $scope.importProfile = '';

      $scope.closeDialog = function() {
        $mdDialog.hide($scope.importProfile);
      };
    }
  };

  profileService.openSettings = function(event, profile) {
    var parentEl = angular.element(document.body);
    $mdDialog.show({
      parent: parentEl,
      targetEvent: event,
      focusOnOpen: false,
      templateUrl: 'settings.tmpl.html',
      locals: {
        profile: profile
      },
      controller: DialogController_
    }).catch(angular.noop);
    function DialogController_($scope, $mdDialog, profile) {
      $scope.profile = profile;

      $scope.closeDialog = function() {
        $mdDialog.hide();
      };
    }
  };

  profileService.openCloudBackup = (event) => {
    const parentEl = angular.element(document.body);
    $mdDialog.show({
      parent: parentEl,
      targetEvent: event,
      focusOnOpen: false,
      templateUrl: 'cloudbackupdialog.tmpl.html',
      controller: DialogController_
    }).then((profiles) => {
      if (!profiles) {
        return;
      }
      try {
        dataSource.profiles = profiles;
        dataSource.selectedProfile = dataSource.profiles[0];
        dataSource.save();

        $mdToast.show(
          $mdToast.simple()
            .content('Profiles successfully import')
            .position('top')
            .hideDelay(1000)
        ).catch(angular.noop);
      } catch (e) {
        $mdToast.show(
          $mdToast.simple()
            .content('Failed to import profiles')
            .position('top')
            .hideDelay(1000)
        ).catch(angular.noop);
      }
    }).catch(angular.noop);
    function DialogController_($scope, $mdDialog) {
      browser.storage.sync.get(null, (items) => {
          let savedData = [];
          if (!items) {
            items = [];
          }
          for (const key in items) {
            try {
              const serializedProfiles = items[key];
              const profiles = angular.fromJson(serializedProfiles);
              for (let profile of profiles) {
                fixProfile(profile);
              }
              savedData.push({
                'timeInMs': key,
                'profiles': profiles,
              });
            } catch(e) {
              // skip invalid profile.
            }
          }
          $scope.savedData = savedData;
          if (!$scope.$$destroyed) {
            $scope.$applyAsync();
          }
        });

      $scope.selectProfiles = function(profiles) {
        $mdDialog.hide(profiles);
      };

      $scope.closeDialog = function() {
        $mdDialog.hide();
      };
    }
  };
  return profileService;
});

modHeader.factory('autocompleteService', function(
    dataSource) {
  var autocompleteService = {};

  autocompleteService.requestHeaderNames = [
    'Authorization',
    'Cache-Control',
    'Connection',
    'Content-Length',
    'Host',
    'If-Modified-Since',
    'If-None-Match',
    'If-Range',
    'Partial-Data',
    'Pragma',
    'Proxy-Authorization',
    'Proxy-Connection',
    'Transfer-Encoding',
    'Accept',
    'Accept-Charset',
    'Accept-Encoding',
    'Accept-Language',
    'Accept-Datetime',
    'Cookie',
    'Content-MD5',
    'Content-Type',
    'Date',
    'Expect',
    'From',
    'If-Match',
    'If-Unmodified-Since',
    'Max-Forwards',
    'Origin',
    'Range',
    'Referer',
    'TE',
    'User-Agent',
    'Upgrade',
    'Via',
    'Warning',
    'X-Forwarded-For',
    'X-Forwarded-Host',
    'X-Forwarded-Proto',
    'Front-End-Https',
    'X-Http-Method-Override',
    'X-ATT-DeviceId',
    'X-Wap-Profile',
    'X-UIDH',
    'X-Csrf-Token'];
  autocompleteService.requestHeaderValues = [];
  autocompleteService.responseHeaderNames = [
    'Access-Control-Allow-Origin',
    'Accept-Patch',
    'Accept-Ranges',
    'Age',
    'Allow',
    'Connection',
    'Content-Disposition',
    'Content-Encoding',
    'Content-Language',
    'Content-Length',
    'Content-Location',
    'Content-MD5',
    'Content-Range',
    'Content-Type',
    'Date',
    'ETag',
    'Expires',
    'Last-Modified',
    'Link',
    'Location',
    'P3P',
    'Pragma',
    'Proxy-Authenticate',
    'Public-Key-Pins',
    'Refresh',
    'Retry-After',
    'Server',
    'Set-Cookie',
    'Strict-Transport-Security',
    'Trailer',
    'Transfer-Encoding',
    'Upgrade',
    'Vary',
    'Via',
    'Warning',
    'WWW-Authenticate',
    'X-Frame-Options',
    'X-XSS-Protection',
    'Content-Security-Policy',
    'X-Content-Type-Options',
    'X-Powered-By',
    'X-UA-Compatible',
    'X-Content-Duration',
    'X-Content-Security-Policy',
    'X-WebKit-CSP',
  ];
  autocompleteService.responseHeaderValues = [];

  function createFilterFor_(query) {
    var lowercaseQuery = angular.lowercase(query);
    return function filterFn(item) {
      return (angular.lowercase(item).indexOf(lowercaseQuery) == 0);
    };
  }

  autocompleteService.query = function(cache, sourceHeaderList, field, query) {
    if (!query || query.length < 2) {
      return [];
    }
    angular.forEach(sourceHeaderList, function(header) {
      if (header[field] != query && cache.indexOf(header[field]) < 0) {
        cache.push(header[field]);
      }
    });
    return cache.filter(createFilterFor_(query));
  };
  return autocompleteService;
});

modHeader.controller('SortingController', function($filter, dataSource) {
  this.order = function(profile, predicate, listName) {
    dataSource.reverse = (dataSource.predicate === predicate)
        ? !dataSource.reverse : false;
    dataSource.predicate = predicate;
    var orderBy = $filter('orderBy');
    if (!listName || listName === 'headers') {
      profile.headers = orderBy(
          profile.headers, dataSource.predicate, dataSource.reverse);
    }
    if (listName === 'respHeaders') {
      profile.respHeaders = orderBy(
          profile.respHeaders, dataSource.predicate, dataSource.reverse);
    }
    if (listName === 'cookies' && profile.cookies) {
      profile.cookies = orderBy(
          profile.cookies, dataSource.predicate, dataSource.reverse);
    }
  };
});

modHeader.controller('AppController', function(
    $scope, $mdSidenav, $mdUtil, $window, $mdToast, $timeout,
    dataSource, profileService, autocompleteService) {
  let popupActive = true;

  const scheduleSave = $mdUtil.debounce(function() {
    dataSource.save();
  }, 300);

  $scope.toggleSidenav = $mdUtil.debounce(function() {
    if (!popupActive || $scope.$$destroyed) {
      return;
    }
    $mdSidenav('left').toggle().catch(angular.noop);
  }, 300);

  browser.storage.local.get(null, function(items) {
    let storageChanged = false;
    Object.entries(items || {}).forEach(([key, value]) => {
      if (value !== undefined && window.localStorage.getItem(key) !== String(value)) {
        Storage.prototype.setItem.call(window.localStorage, key, String(value));
        storageChanged = true;
      }
    });
    if (storageChanged) {
      dataSource.loadFromStorage();
      if (popupActive && !$scope.$$destroyed) {
        $scope.$applyAsync();
      }
    }
  });

  $scope.$watch('dataSource.selectedProfile', function(newProfile, oldProfile) {
    if (!newProfile || newProfile === oldProfile) {
      return;
    }
    scheduleSave();
  }, true);

  $scope.$on('$destroy', function() {
    popupActive = false;
    dataSource.save();
  });

  $window.addEventListener('pagehide', function() {
    dataSource.save();
  });

  $scope.openLink = function(link) {
    browser.tabs.create({url: link});
  };

  $scope.autocompleteService = autocompleteService;
  $scope.dataSource = dataSource;
  $scope.profileService = profileService;

  $timeout(function() {
    if (!popupActive || $scope.$$destroyed) {
      return;
    }
    const tips = [
      {text: 'Tip: You can switch between multiple profile'},
      {text: 'Tip: You can export your profile to share with others'},
      {text: 'Tip: Tab lock will apply the modification only to locked tab'},
      {text: 'Tip: Add filter will let you use regex to limit modification'},
      {text: 'Tip: Use the checkbox to quickly toggle header modification'},
      {text: 'Tip: Click on the column name to sort'},
      {text: 'Tip: Add filter also allows you to filter by resource type'},
      {text: 'Tip: Go to profile setting to toggle comment column'},
      {text: 'Tip: Append header value to existing one in profile setting'},
      {text: 'Tip: Pause button will temporarily pause all modifications'},
      {text: 'Tip: Use redirect URLs to rewrite request URLs with regex'},
      {text: 'Tip: Redirect From uses regex; use $1 in To for capture groups'}
    ];
    const tip = tips[Math.floor(Math.random() * tips.length)];
    $mdToast.show({
      position: 'bottom',
      controller: 'ToastCtrl',
      controllerAs: 'ctrl',
      bindToController: true,
      locals: {toastMessage: tip.text, buttonText: tip.buttonText, url: tip.url},
      templateUrl: 'footer.tmpl.html'
    }).catch(angular.noop);
  }, 500);
});


modHeader.controller('ToastCtrl', function($mdToast, $mdDialog, $document, $scope) {
  let ctrl = this;

  ctrl.goToUrl = function(url) {
    browser.tabs.create({url: url});
  };
});
