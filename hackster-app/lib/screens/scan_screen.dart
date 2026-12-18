import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:spotify_sdk/spotify_sdk.dart';

import '../theme.dart';

/// Camera viewfinder with a sweeping laser, plus the song that was just
/// played (shown only after the round is over, so it never spoils).
class ScanScreen extends StatefulWidget {
  const ScanScreen({
    super.key,
    required this.onDetect,
    this.justPlayed,
    this.justPlayedImage,
  });

  final void Function(BarcodeCapture capture) onDetect;
  final Track? justPlayed;
  final Uint8List? justPlayedImage;

  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen>
    with SingleTickerProviderStateMixin {
  // MobileScanner disposes this controller when it leaves the tree.
  final MobileScannerController _scanner = MobileScannerController();

  late final AnimationController _laser = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1300),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.of(context).disableAnimations) {
      _laser.value = 0.5;
      _laser.stop();
    } else if (!_laser.isAnimating) {
      _laser.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _laser.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final size = math.min(MediaQuery.of(context).size.width - 64, 360.0);
    return SafeArea(
      child: NeonContent(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(32, 48, 32, 32),
          child: Column(
            children: [
              const Text(
                'Scan the next card',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontFamily: NeonFonts.display,
                  fontSize: 26,
                  color: NeonColors.text,
                ),
              ),
              const SizedBox(height: 24),
              SizedBox(
                width: size,
                height: size,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(24),
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      const ColoredBox(color: NeonColors.surface),
                      MobileScanner(
                        controller: _scanner,
                        onDetect: widget.onDetect,
                      ),
                      AnimatedBuilder(
                        animation: _laser,
                        builder: (context, _) => CustomPaint(
                          painter: _ViewfinderPainter(
                            laser: Curves.easeInOut.transform(_laser.value),
                            blink: 0.55 + 0.45 * _laser.value,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 24),
              const Text(
                'Hold the QR side inside the frame.\nThe song starts as soon as it is read.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 14,
                  height: 1.6,
                  color: NeonColors.textMuted,
                ),
              ),
              const Spacer(),
              if (widget.justPlayed != null)
                _JustPlayed(
                  track: widget.justPlayed!,
                  image: widget.justPlayedImage,
                ),
              const SizedBox(height: 16),
              ValueListenableBuilder<bool?>(
                valueListenable: _scanner.hasTorchState,
                builder: (context, hasTorch, _) {
                  if (hasTorch != true) return const SizedBox(height: 58);
                  return ValueListenableBuilder<TorchState>(
                    valueListenable: _scanner.torchState,
                    builder: (context, torch, _) => NeonRoundButton(
                      tooltip: 'Torch',
                      active: torch == TorchState.on,
                      onPressed: _scanner.toggleTorch,
                      child: Icon(
                        torch == TorchState.on
                            ? Icons.flashlight_on_rounded
                            : Icons.flashlight_off_rounded,
                        size: 22,
                      ),
                    ),
                  );
                },
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _JustPlayed extends StatelessWidget {
  const _JustPlayed({required this.track, this.image});

  final Track track;
  final Uint8List? image;

  @override
  Widget build(BuildContext context) {
    final artist = track.artists.isNotEmpty ? track.artists.first.name : null;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 500),
      curve: Curves.easeOutCubic,
      builder: (context, t, child) => Opacity(
        opacity: t,
        child:
            Transform.translate(offset: Offset(0, 18 * (1 - t)), child: child),
      ),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        decoration: BoxDecoration(
          color: NeonColors.surface,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: NeonColors.outline),
        ),
        child: Row(
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: SizedBox(
                width: 44,
                height: 44,
                child: image != null
                    ? Image.memory(image!, fit: BoxFit.cover)
                    : const ColoredBox(
                        color: NeonColors.deep,
                        child: Icon(Icons.album_rounded,
                            color: NeonColors.accent, size: 24),
                      ),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'JUST PLAYED',
                    style: TextStyle(
                      fontSize: 11,
                      letterSpacing: 2,
                      color: NeonColors.textFaint,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    artist != null ? '${track.name} · $artist' : track.name,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: NeonColors.text,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Corner brackets and the laser line drawn over the camera image.
class _ViewfinderPainter extends CustomPainter {
  _ViewfinderPainter({required this.laser, required this.blink});

  final double laser;
  final double blink;

  @override
  void paint(Canvas canvas, Size size) {
    const inset = 14.0, arm = 44.0, radius = 10.0;
    final bracket = Paint()
      ..color = NeonColors.accent.withOpacity(blink)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 4
      ..strokeCap = StrokeCap.round;

    void corner(double x, double y, double dx, double dy) {
      final path = Path()
        ..moveTo(x, y + dy * arm)
        ..lineTo(x, y + dy * radius)
        ..quadraticBezierTo(x, y, x + dx * radius, y)
        ..lineTo(x + dx * arm, y);
      canvas.drawPath(path, bracket);
    }

    corner(inset, inset, 1, 1);
    corner(size.width - inset, inset, -1, 1);
    corner(inset, size.height - inset, 1, -1);
    corner(size.width - inset, size.height - inset, -1, -1);

    final y = size.height * (0.08 + 0.8 * laser);
    final line = Rect.fromLTRB(18, y - 1.5, size.width - 18, y + 1.5);
    canvas.drawRect(
      line.inflate(6),
      Paint()
        ..color = NeonColors.accent.withOpacity(0.35)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 10),
    );
    canvas.drawRect(line, Paint()..color = NeonColors.accent);
  }

  @override
  bool shouldRepaint(_ViewfinderPainter old) =>
      old.laser != laser || old.blink != blink;
}
