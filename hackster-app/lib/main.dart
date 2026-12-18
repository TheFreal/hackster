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
  String? connectError;

  Track? currentTrack;
  Track? justPlayed;
  Uint8List? justPlayedImage;

  bool isPaused = true;
  int positionMs = 0;
  DateTime positionAt = DateTime.now();

  StreamSubscription? _connectionSub, _playerSub;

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
          onRestart: () => SpotifySdk.seekTo(positionedMilliseconds: 0),
          onSkip: () =>
              SpotifySdk.seekToRelativePosition(relativeMilliseconds: 15000),
          onNext: nextCard,
        );
        break;
    }

    return Scaffold(
      backgroundColor: NeonColors.background,
      body: AnimatedSwitcher(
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
    );
  }

  void onDetect(BarcodeCapture capture) {
    if (phase != _Phase.scan || capture.barcodes.isEmpty) return;
    final uri = capture.barcodes.first.rawValue;
    log('Scanned: $uri');
    if (uri == null || !uri.startsWith('spotify:')) return;

    HapticFeedback.heavyImpact();
    setState(() {
      listening = true;
      isPaused = false;
      positionMs = 0;
      positionAt = DateTime.now();
      currentTrack = null;
    });
    Wakelock.enable();
    SpotifySdk.play(spotifyUri: uri).catchError((Object e) {
      log(e.toString());
      setState(() => listening = false);
    });
  }

  void togglePlayback() {
    HapticFeedback.selectionClick();
    if (isPaused) {
      SpotifySdk.resume();
    } else {
      SpotifySdk.pause();
    }
  }

  /// Ends the round: stops the song and goes back to the scanner, where the
  /// song is shown now that the card has been turned over.
  void nextCard() {
    HapticFeedback.selectionClick();
    SpotifySdk.pause();
    Wakelock.disable();
    final finished = currentTrack;
    setState(() {
      listening = false;
      justPlayed = finished;
      justPlayedImage = null;
    });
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
      setState(() => connected = event.connected);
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
