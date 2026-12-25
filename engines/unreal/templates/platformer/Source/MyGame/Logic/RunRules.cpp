#include "Logic/RunRules.h"

bool FRunLevel::IsSolid(double X, double Y) const
{
	const int32 Row = Rows.Num() - 1 - FMath::FloorToInt32(Y / Tile);
	const int32 Column = FMath::FloorToInt32(X / Tile);
	return Rows.IsValidIndex(Row) && Column >= 0 && Column < Rows[Row].Len() && Rows[Row][Column] == TEXT('#');
}

FRunLevel FRunLevel::Read(const TArray<FString>& Map)
{
	FRunLevel Level;
	Level.Rows = Map;
	for (int32 Row = 0; Row < Map.Num(); ++Row)
	{
		for (int32 Column = 0; Column < Map[Row].Len(); ++Column)
		{
			const FVector2D Spot((Column + 0.5) * Tile, (Map.Num() - Row - 0.5) * Tile);
			switch (Map[Row][Column])
			{
			case TEXT('o'): Level.Coins.Add(Spot); break;
			case TEXT('^'): Level.Spikes.Add(Spot); break;
			case TEXT('S'): Level.Start = Spot; break;
			case TEXT('F'): Level.Flag = Spot; break;
			default: break;
			}
		}
	}
	return Level;
}

FRunLevel FRunLevel::First()
{
	return Read({
		TEXT(".......................o........................"),
		TEXT("......................###...............o......."),
		TEXT("...........o.......................o...###......"),
		TEXT("..........###....o............o...###..........."),
		TEXT("................###..........###.............F.."),
		TEXT(".S......o.................o..............o...##."),
		TEXT(".....######........^....####....^^....######.##."),
		TEXT("##########..############..#############..####.##"),
		TEXT("##########..############..#############..####.##"),
	});
}

FRunWorld::FRunWorld(const FRunLevel& InLevel) : Level(InLevel), Position(InLevel.Start) {}

bool FRunWorld::IsBlocked(double X, double Y) const
{
	const double Edge = Tuning.HalfSize - 0.02;
	return Level.IsSolid(X - Edge, Y - Edge) || Level.IsSolid(X + Edge, Y - Edge) || Level.IsSolid(X - Edge, Y + Edge) || Level.IsSolid(X + Edge, Y + Edge);
}

void FRunWorld::GoBack()
{
	Falls += 1;
	Position = Level.Start;
	Velocity = FVector2D::ZeroVector;
	JumpWish = 0.f;
	AirTime = 1.f;
}

void FRunWorld::Step(const FRunInput& Input, float DeltaTime)
{
	if (bWon) return;
	Velocity.X += (Input.Move * Tuning.Speed - Velocity.X) * (1.0 - FMath::Exp(-DeltaTime * (bGrounded ? 18.f : 10.f)));
	if (Input.Move != 0.f) Facing = FMath::Sign(Input.Move);

	// 조금 일찍 누르거나 발판에서 막 떨어진 뒤에 눌러도 뛰게 해 준다.
	JumpWish = Input.bJumpPressed ? Tuning.JumpBuffer : FMath::Max(0.f, JumpWish - DeltaTime);
	AirTime = bGrounded ? 0.f : AirTime + DeltaTime;
	if (JumpWish > 0.f && AirTime <= Tuning.CoyoteTime)
	{
		Velocity.Y = Tuning.Jump;
		JumpWish = 0.f;
		AirTime = 1.f;
		bGrounded = false;
	}
	if (Velocity.Y > 0.0 && !Input.bJumpHeld) Velocity.Y *= FMath::Pow(Tuning.JumpCut, DeltaTime * 20.f);
	Velocity.Y = FMath::Max(-Tuning.FallSpeed, Velocity.Y - Tuning.Gravity * DeltaTime);

	const double NextX = Position.X + Velocity.X * DeltaTime;
	if (IsBlocked(NextX, Position.Y)) Velocity.X = 0.0; else Position.X = NextX;
	const double NextY = Position.Y + Velocity.Y * DeltaTime;
	if (IsBlocked(Position.X, NextY))
	{
		bGrounded = Velocity.Y <= 0.0;
		if (bGrounded) Position.Y = FMath::CeilToDouble((NextY - Tuning.HalfSize) / FRunLevel::Tile) * FRunLevel::Tile + Tuning.HalfSize;
		Velocity.Y = 0.0;
	}
	else
	{
		Position.Y = NextY;
		bGrounded = false;
	}

	const auto IsNear = [this](const FVector2D& Spot, double Distance) { return FMath::Abs(Spot.X - Position.X) < Distance && FMath::Abs(Spot.Y - Position.Y) < Distance; };
	Coins += Level.Coins.RemoveAll([&](const FVector2D& Coin) { return IsNear(Coin, 70.0); });
	if (Position.Y < -300.0 || Level.Spikes.ContainsByPredicate([&](const FVector2D& Spike) { return IsNear(Spike, 60.0); })) GoBack();
	else if (IsNear(Level.Flag, 85.0)) bWon = true;
}
