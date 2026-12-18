import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme.dart';

/// First screen: logo with a live equalizer and the Spotify connect button.
class ConnectScreen extends StatefulWidget {
  const ConnectScreen({
    super.key,
    required this.connecting,
    required this.error,
    required this.onConnect,
  });

  final bool connecting;
  final String? error;
  final VoidCallback onConnect;

  @override
  State<ConnectScreen> createState() => _ConnectScreenState();
}

class _ConnectScreenState extends State<ConnectScreen>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 6),
  );

  static const _speeds = [1.1, 1.6, 0.9, 1.4, 1.0, 1.8, 0.8, 1.3, 1.2];

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.of(context).disableAnimations) {
      _controller.value = 0.3;
      _controller.stop();
    } else if (!_controller.isAnimating) {
      _controller.repeat();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final m = NeonMetrics.of(context);
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: m.sidePadding,
          vertical: m(32),
        ),
        child: Column(
          children: [
            Expanded(
              child: Center(
                child: AnimatedBuilder(
                  animation: _controller,
                  builder: (context, _) => _logo(m),
                ),
              ),
            ),
            NeonButton(
              label: widget.connecting ? 'Connecting…' : 'Connect Spotify',
              glow: !widget.connecting,
              onPressed: widget.connecting ? null : widget.onConnect,
              icon: widget.connecting
                  ? SizedBox(
                      width: m(20),
                      height: m(20),
                      child: const CircularProgressIndicator(
                        strokeWidth: 2.5,
                        color: NeonColors.onAccent,
                      ),
                    )
                  : Icon(Icons.music_note_rounded, size: m(22)),
            ),
            SizedBox(height: m(16)),
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 300),
              child: Text(
                widget.error ?? 'Full playback needs Spotify Premium',
                key: ValueKey(widget.error),
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: m(12),
                  height: 1.5,
                  color: widget.error != null
                      ? NeonColors.textMuted
                      : NeonColors.textFaint,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _logo(NeonMetrics m) {
    final t = _controller.value * 2 * math.pi;
    final glow = 0.5 + 0.5 * math.sin(t * 2);
    final barHeight = m(72);
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        SizedBox(
          height: barHeight,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              for (var i = 0; i < _speeds.length; i++)
                Container(
                  margin: EdgeInsets.symmetric(horizontal: m(3.5)),
                  width: m(12),
                  height: barHeight *
                      (0.25 +
                          0.75 *
                              (0.5 +
                                  0.5 *
                                      math.sin(t * _speeds[i] * 4 + i * 0.9))),
                  decoration: BoxDecoration(
                    color: NeonColors.accent,
                    borderRadius: BorderRadius.circular(m(6)),
                  ),
                ),
            ],
          ),
        ),
        SizedBox(height: m(32)),
        SizedBox(
          width: m.contentWidth,
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              'HACKSTER',
              style: TextStyle(
                fontFamily: NeonFonts.display,
                fontSize: m(52),
                letterSpacing: 2,
                color: NeonColors.accent,
                shadows: [
                  Shadow(
                    color: NeonColors.accent.withOpacity(0.55 + 0.4 * glow),
                    blurRadius: m(18 + 16 * glow),
                  ),
                ],
              ),
            ),
          ),
        ),
        SizedBox(height: m(24)),
        Text(
          'Scan a card. Hear the song.\nGuess the year.',
          textAlign: TextAlign.center,
          style: TextStyle(
            fontSize: m(16),
            height: 1.6,
            color: NeonColors.textMuted,
          ),
        ),
      ],
    );
  }
}
