// 부팅과 게임 루프. 규칙은 src/logic/, 그리기와 입력은 src/ui/에 둔다.
const canvas = document.getElementById('game');
const context = canvas.getContext('2d');

function draw() {
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  context.fillStyle = '#f2f2ee';
  context.font = '20px "Malgun Gothic", sans-serif';
  context.textAlign = 'center';
  context.fillText('아직 만든 것이 없어요', innerWidth / 2, innerHeight / 2);
}

addEventListener('resize', draw);
draw();
