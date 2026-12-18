import 'dart:async';
import 'dart:developer';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:spotify_sdk/spotify_sdk.dart';
import 'package:wakelock/wakelock.dart';

import 'screens/connect_screen.dart';
import 'screens/player_screen.dart';
import 'screens/scan_screen.dart';
import 'theme.dart';
import 'widgets/neon_toast.dart';

void main() {
  runApp(const MyApp());
}

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    SystemChrome.setSystemUIOverlayStyle(
      SystemUiOverlayStyle(
        systemStatusBarContrastEnforced: true,
        systemNavigationBarColor: Colors.black.withOpacity(0.002),
        systemNavigationBarDividerColor: Colors.transparent,
        systemNavigationBarIconBrightness: Brightness.light,
        statusBarIconBrightness: Brightness.light,
      ),
    );

    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge,
        overlays: [SystemUiOverlay.top]);

    SystemChrome.setPreferredOrientations([
      DeviceOrientation.portraitUp,
      DeviceOrientation.portraitDown,
    ]);

    return MaterialApp(
      title: 'HACKSTER',
      debugShowCheckedModeBanner: false,
      theme: buildNeonTheme(),
      home: const MyHomePage(),
    );
  }
}

enum _Phase { connect, scan, listen }

class MyHomePage extends StatefulWidget {
  const MyHomePage({super.key});

  @override
  State<MyHomePage> createState() => _MyHomePageState();
}

class _MyHomePageState extends State<MyHomePage> {
  bool connected = false, connecting = false;

  /// True from a successful scan until "Next card" is tapped.
  bool listening = false;

  /// Keeps the screen on everywhere, not only while a song plays.
  bool keepAwake = false;
  String? connectError;

  Track? currentTrack;
  Track? justPlayed;
  Uint8List? justPlayedImage;

  bool isPaused = true;
  int positionMs = 0;
  DateTime positionAt = DateTime.now();

  StreamSubscription? _connectionSub, _playerSub;

  String? toast;
  Timer? _toastTimer, _startCheck;

  /// Last QR value that was rejected, so holding a wrong code in front of
  /// the camera doesn't repeat the message and vibration every frame.
  String? _rejectedCode;
  DateTime _rejectedAt = DateTime(0);

  _Phase get phase {
    if (!connected) return _Phase.connect;
    return listening ? _Phase.listen : _Phase.scan;
  }

  @override
  void initState() {
    super.initState();
    setupSpotify();
  }

  @override
  void dispose() {
    _connectionSub?.cancel();
    _playerSub?.cancel();
    _toastTimer?.cancel();
    _startCheck?.cancel();
    Wakelock.disable();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    Widget screen;
    switch (phase) {
      case _Phase.connect:
        screen = ConnectScreen(
          connecting: connecting,
          error: connectError,
          onConnect: setupSpotify,
        );
        break;
      case _Phase.scan:
        screen = ScanScreen(
          onDetect: onDetect,
          keepAwake: keepAwake,
          onToggleKeepAwake: toggleKeepAwake,
          justPlayed: justPlayed,
          justPlayedImage: justPlayedImage,
        );
        break;
      case _Phase.listen:
        screen = PlayerScreen(
          isPaused: isPaused,
          positionMs: positionMs,
          positionAt: positionAt,
          durationMs: currentTrack?.duration ?? 0,
          onToggle: togglePlayback,
          onRestart: () =>
              _spotify(() => SpotifySdk.seekTo(positionedMilliseconds: 0)),
          onSkip: () => _spotify(() =>
              SpotifySdk.seekToRelativePosition(relativeMilliseconds: 15000)),
          onNext: nextCard,
        );
        break;
    }

    return Scaffold(
      backgroundColor: NeonColors.background,
      body: Stack(
        fit: StackFit.expand,
        children: [
          AnimatedSwitcher(
            duration: const Duration(milliseconds: 450),
            switchInCurve: Curves.easeOutCubic,
            switchOutCurve: Curves.easeInCubic,
            transitionBuilder: (child, animation) => FadeTransition(
              opacity: animation,
              child: SlideTransition(
                position: Tween(
                  begin: const Offset(0, 0.03),
                  end: Offset.zero,
                ).animate(animation),
                child: child,
              ),
            ),
            // Fill the whole screen; the default layout lets screens shrink.
            layoutBuilder: (current, previous) => Stack(
              fit: StackFit.expand,
              children: [...previous, if (current != null) current],
            ),
            child: KeyedSubtree(key: ValueKey(phase), child: screen),
          ),
          NeonToast(message: toast, onTap: hideToast),
        ],
      ),
    );
  }

  /// The screen stays on during a round (a lock screen could show the song)
  /// and, with the keep-awake toggle, all the time.
  void _syncWakelock() {
    Wakelock.toggle(enable: keepAwake || (connected && listening));
  }

  void toggleKeepAwake() {
    HapticFeedback.selectionClick();
    setState(() => keepAwake = !keepAwake);
    _syncWakelock();
    showToast(
      keepAwake ? 'Screen stays on.' : 'Screen can sleep again.',
      error: false,
    );
  }

  /// Shows a short, non-blocking message at the top of the screen.
  void showToast(String message, {bool error = true}) {
    if (!mounted) return;
    if (error) _errorHaptic();
    _toastTimer?.cancel();
    setState(() => toast = message);
    _toastTimer = Timer(const Duration(milliseconds: 2800), hideToast);
  }

  void hideToast() {
    _toastTimer?.cancel();
    if (mounted && toast != null) setState(() => toast = null);
  }

  /// Two short buzzes, clearly different from the single scan success thud.
  Future<void> _errorHaptic() async {
    await HapticFeedback.heavyImpact();
    await Future.delayed(const Duration(milliseconds: 120));
    await HapticFeedback.heavyImpact();
  }

  /// Runs a Spotify remote command and reports failures without blocking.
  Future<void> _spotify(Future Function() command) async {
    try {
      await command();
    } catch (e) {
      log(e.toString());
      showToast("Spotify didn't respond. Try again.");
    }
  }

  void onDetect(BarcodeCapture capture) {
    if (phase != _Phase.scan || capture.barcodes.isEmpty) return;
    final uri = capture.barcodes.first.rawValue;
    log('Scanned: $uri');
    if (uri == null || !uri.startsWith('spotify:track:')) {
      final now = DateTime.now();
      if (uri != _rejectedCode ||
          now.difference(_rejectedAt) > const Duration(seconds: 4)) {
        _rejectedCode = uri;
        _rejectedAt = now;
        showToast(uri == null
            ? "Couldn't read that code. Try again."
            : "That's not a Hackster card.");
      }
      return;
    }

    HapticFeedback.heavyImpact();
    setState(() {
      listening = true;
      isPaused = false;
      positionMs = 0;
      positionAt = DateTime.now();
      currentTrack = null;
    });
    _syncWakelock();
    SpotifySdk.play(spotifyUri: uri).catchError((Object e) {
      log(e.toString());
      _failedToStart();
    });
    // Spotify may accept the command but never play (unavailable track,
    // offline). If the scanned song isn't playing after a while, say so.
    _startCheck?.cancel();
    _startCheck = Timer(const Duration(seconds: 6), () {
      if (listening && currentTrack?.uri != uri) _failedToStart();
    });
  }

  void _failedToStart() {
    _startCheck?.cancel();
    if (!mounted || !listening) return;
    SpotifySdk.pause().catchError((Object e) => log(e.toString()));
    setState(() => listening = false);
    _syncWakelock();
    showToast("This song didn't start. Scan it again.");
  }

  void togglePlayback() {
    HapticFeedback.selectionClick();
    _spotify(isPaused ? SpotifySdk.resume : SpotifySdk.pause);
  }

  /// Ends the round: stops the song and goes back to the scanner, where the
  /// song is shown now that the card has been turned over.
  void nextCard() {
    HapticFeedback.selectionClick();
    _startCheck?.cancel();
    _spotify(SpotifySdk.pause);
    final finished = currentTrack;
    setState(() {
      listening = false;
      justPlayed = finished;
      justPlayedImage = null;
    });
    _syncWakelock();
    if (finished != null) updateImage(finished.imageUri);
  }

  Future<void> setupSpotify() async {
    if (connecting) return;
    setState(() {
      connecting = true;
      connectError = null;
    });
    bool success = false;
    try {
      success = await SpotifySdk.connectToSpotifyRemote(
          clientId: "07b123f034394b31a685bad127cc9a1d",
          redirectUrl: "de.freal.hackster://callback");
    } catch (e) {
      log(e.toString());
    }
    if (!mounted) return;
    setState(() {
      connecting = false;
      connected = success;
      if (!success) {
        connectError =
            "Couldn't reach Spotify.\nIs the app installed and signed in?";
      }
    });
    if (!success) return;

    _connectionSub ??= SpotifySdk.subscribeConnectionStatus().listen((event) {
      log(event.toString());
      if (connected && !event.connected) {
        listening = false;
        connectError = 'Lost connection to Spotify.\nTap to reconnect.';
      }
      setState(() => connected = event.connected);
      _syncWakelock();
    });
    _playerSub ??= SpotifySdk.subscribePlayerState().listen(onPlayerState);
  }

  void onPlayerState(PlayerState event) {
    setState(() {
      isPaused = event.isPaused;
      positionMs = event.playbackPosition;
      positionAt = DateTime.now();
      if (listening && event.track != null) currentTrack = event.track;
    });
    log("Paused: ${event.isPaused}, track: ${event.track?.name}");
  }

  Future<void> updateImage(ImageUri uri) async {
    try {
      final albumArt = await SpotifySdk.getImage(
        imageUri: uri,
        dimension: ImageDimension.thumbnail,
      );
      if (mounted && justPlayed?.imageUri.raw == uri.raw) {
        setState(() => justPlayedImage = albumArt);
      }
    } catch (e) {
      log(e.toString());
    }
  }
}
