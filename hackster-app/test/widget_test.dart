import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:hackster/screens/connect_screen.dart';
import 'package:hackster/screens/player_screen.dart';
import 'package:hackster/theme.dart';

Widget _wrap(Widget child) => MaterialApp(
      theme: buildNeonTheme(),
      home: Scaffold(body: child),
    );

void main() {
  testWidgets('connect screen calls back and shows errors', (tester) async {
    var taps = 0;
    await tester.pumpWidget(_wrap(ConnectScreen(
      connecting: false,
      error: null,
      onConnect: () => taps++,
    )));
    await tester.tap(find.text('Connect Spotify'));
    expect(taps, 1);

    await tester.pumpWidget(_wrap(ConnectScreen(
      connecting: false,
      error: 'No Spotify',
      onConnect: () {},
    )));
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('No Spotify'), findsOneWidget);
  });

  testWidgets('player controls fire their callbacks', (tester) async {
    final calls = <String>[];
    await tester.pumpWidget(_wrap(PlayerScreen(
      isPaused: false,
      positionMs: 10000,
      positionAt: DateTime.now(),
      durationMs: 200000,
      onToggle: () => calls.add('toggle'),
      onRestart: () => calls.add('restart'),
      onSkip: () => calls.add('skip'),
      onNext: () => calls.add('next'),
    )));
    await tester.tap(find.byIcon(Icons.pause_rounded));
    await tester.tap(find.byIcon(Icons.replay_rounded));
    await tester.tap(find.text('+15'));
    await tester.tap(find.text('Next card'));
    expect(calls, ['toggle', 'restart', 'skip', 'next']);
  });
}
