import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme.dart';

/// Shown while a card's song is playing. It never shows the title,
/// not even when paused: the answer is on the physical card.
class PlayerScreen extends StatefulWidget {
  const PlayerScreen({
    super.key,
    required this.isPaused,
    required this.positionMs,
    required this.positionAt,
    required this.durationMs,
    required this.onToggle,
    required this.onRestart,
    required this.onSkip,
    required this.onNext,
  });

  final bool isPaused;

  /// Playback position reported by Spotify at [positionAt].
  final int positionMs;
  final DateTime positionAt;
  final int durationMs;

  final VoidCallback onToggle;
  final VoidCallback onRestart;
  final VoidCallback onSkip;
  final VoidCallback onNext;

  @override
  State<PlayerScreen> createState() => _PlayerScreenState();
}

class _PlayerScreenState extends State<PlayerScreen>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 3),
  );
  bool _reduceMotion = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _reduceMotion = MediaQuery.of(context).disableAnimations;
    _syncPulse();
  }

  @override
  void didUpdateWidget(PlayerScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncPulse();
  }

  // The pulse controller also drives the progress ring repaint.
  void _syncPulse() {
    if (widget.isPaused) {
      _pulse.stop();
    } else if (!_pulse.isAnimating) {
      _pulse.repeat();
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  double _progress() {
    if (widget.durationMs <= 0) return 0;
    var position = widget.positionMs;
    if (!widget.isPaused) {
      position += DateTime.now().difference(widget.positionAt).inMilliseconds;
    }
    return (position / widget.durationMs).clamp(0.0, 1.0);
  }

  @override
  Widget build(BuildContext context) {
    final m = NeonMetrics.of(context);
    final ring = math.min(m.contentWidth * 0.8, m.height * 0.45);
    return AnimatedContainer(
      duration: const Duration(milliseconds: 500),
      curve: Curves.easeInOut,
      color: widget.isPaused ? NeonColors.surface : NeonColors.deep,
      child: SafeArea(
        child: Padding(
          padding:
              EdgeInsets.fromLTRB(m.sidePadding, m(24), m.sidePadding, m(28)),
          child: Column(
            children: [
              const Spacer(),
              SizedBox(
                width: ring,
                height: ring,
                child: AnimatedBuilder(
                  animation: _pulse,
                  builder: (context, child) => CustomPaint(
                    painter: _PulsePainter(
                      phase: _reduceMotion ? null : _pulse.value,
                      progress: _progress(),
                      scale: m.scale,
                    ),
                    child: child,
                  ),
                  child: Center(
                    child: _PlayPauseButton(
                      size: ring * 0.65,
                      isPaused: widget.isPaused,
                      onPressed: widget.onToggle,
                    ),
                  ),
                ),
              ),
              const Spacer(),
              Text(
                'Place it in your timeline',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontFamily: NeonFonts.display,
                  fontSize: m(28),
                  color: NeonColors.text,
                ),
              ),
              SizedBox(height: m(12)),
              Text(
                'Flip the card when everyone has guessed.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: m(15),
                  height: 1.6,
                  color: NeonColors.textMuted,
                ),
              ),
              const Spacer(),
              Row(
                children: [
                  NeonRoundButton(
                    tooltip: 'Restart song',
                    onPressed: widget.onRestart,
                    child: const Icon(Icons.replay_rounded),
                  ),
                  SizedBox(width: m(12)),
                  NeonRoundButton(
                    tooltip: 'Skip 15 seconds',
                    onPressed: widget.onSkip,
                    child: const Text('+15'),
                  ),
                  SizedBox(width: m(12)),
                  Expanded(
                    child: NeonButton(
                      label: 'Next card',
                      onPressed: widget.onNext,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PlayPauseButton extends StatelessWidget {
  const _PlayPauseButton({
    required this.size,
    required this.isPaused,
    required this.onPressed,
  });

  final double size;
  final bool isPaused;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: isPaused ? 'Resume' : 'Pause',
      child: GestureDetector(
        onTap: onPressed,
        child: AnimatedScale(
          scale: isPaused ? 0.92 : 1,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOutBack,
          child: Container(
            width: size,
            height: size,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: NeonColors.background,
              boxShadow: [
                BoxShadow(
                  color: NeonColors.accent.withOpacity(isPaused ? 0.15 : 0.4),
                  blurRadius: 40,
                ),
              ],
            ),
            child: AnimatedSwitcher(
              duration: const Duration(milliseconds: 200),
              transitionBuilder: (child, animation) =>
                  ScaleTransition(scale: animation, child: child),
              child: Icon(
                isPaused ? Icons.play_arrow_rounded : Icons.pause_rounded,
                key: ValueKey(isPaused),
                size: size * 0.42,
                color: NeonColors.accent,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Expanding rings behind the button and the song progress ring.
class _PulsePainter extends CustomPainter {
  _PulsePainter({
    required this.phase,
    required this.progress,
    required this.scale,
  });

  final double scale;

  /// 0..1 animation phase, or null when motion is reduced.
  final double? phase;
  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final stroke = 8 * scale;
    final radius = size.width / 2 - stroke;

    if (phase != null) {
      for (var i = 0; i < 3; i++) {
        final t = (phase! + i / 3) % 1;
        canvas.drawCircle(
          center,
          radius * (0.6 + 1.3 * t) * 0.75,
          Paint()
            ..style = PaintingStyle.stroke
            ..strokeWidth = 2 * scale
            ..color = NeonColors.accent.withOpacity(0.5 * (1 - t)),
        );
      }
    }

    final track = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..color = NeonColors.accent.withOpacity(0.18);
    canvas.drawCircle(center, radius, track);

    if (progress > 0) {
      canvas.drawArc(
        Rect.fromCircle(center: center, radius: radius),
        -math.pi / 2,
        2 * math.pi * progress,
        false,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = stroke
          ..strokeCap = StrokeCap.round
          ..color = NeonColors.accent,
      );
    }
  }

  @override
  bool shouldRepaint(_PulsePainter old) =>
      old.phase != phase || old.progress != progress || old.scale != scale;
}
