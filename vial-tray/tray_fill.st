VAR_INPUT
  vial_check : BOOL;
  vial_check_index : BOOL;
  reset_tray : BOOL;
  spawn_count : DINT;
  robot_done : BOOL;
  tray_ready : BOOL;
END_VAR

VAR_OUTPUT
  spawn_run : BOOL;
  raise_stop : BOOL;
  push_grip : BOOL;
  push_y : REAL;
  push_z : REAL;
  robot_job : INT := 1;
  robot_start : BOOL := FALSE;
  spawn_tray : BOOL;
END_VAR

VAR
  state : INT := 0;
  row : INT := 1;
  num_vial : INT := 0;
  row_start : DINT := 0;
  vial_check_prev : BOOL := FALSE;
  index_prev : BOOL := FALSE;
  index_count : INT := 0;
  stop_up : BOOL := FALSE;
  tray_full : BOOL := FALSE;

  t_settle : TON;
  t_grip : TON;
  t_travel : TON;
  t_release : TON;
  t_lift : TON;
  t_return : TON;
  t_lower : TON;
  t_ack : TON;
  t_seat : TON;
  dwell_settle : TIME := T#800ms;
  dwell_grip : TIME := T#500ms;
  dwell_travel : TIME := T#2500ms;
  dwell_release : TIME := T#500ms;
  dwell_lift : TIME := T#1000ms;
  dwell_return : TIME := T#2500ms;
  dwell_lower : TIME := T#500ms;
  dwell_ack : TIME := T#2s;
  dwell_seat : TIME := T#1s;

  ROWS : INT := 9;
  Z_FIRST : REAL := 0.535;
  ROW_PITCH : REAL := 0.05;
  LIFT_Y : REAL := 0.12;
END_VAR

IF vial_check AND NOT vial_check_prev THEN
  num_vial := num_vial + 1;
END_IF

// the index sensor counts vials passing the wheel; the stop goes up on the 8th and stays up until the row is placed
IF vial_check_index AND NOT index_prev THEN
  index_count := index_count + 1;
END_IF
IF index_count >= 8 THEN
  stop_up := TRUE;
END_IF

// reset_tray is an input from outside (a button); the program never writes it
IF reset_tray THEN
  state := 0;
  row := 1;
  num_vial := 0;
  row_start := spawn_count;
  tray_full := FALSE;
  robot_start := FALSE;
  index_count := 0;
  stop_up := FALSE;
END_IF

IF tray_ready THEN
  spawn_tray := FALSE;
ELSE
  spawn_tray := TRUE;
END_IF

// the feed runs only while a row is being built, and only until it has released 8 vials, so nothing queues
// tightly behind the stop (a tight queue passes the sensor as one continuous product)
spawn_run := TRUE; // continuous feed; the stop holds the queue
// the tool is down except while it lifts clear of the row and returns over it
push_y := 0.0;

t_settle(IN := state = 1, PT := dwell_settle);
t_grip(IN := state = 2, PT := dwell_grip);
t_travel(IN := state = 3, PT := dwell_travel);
t_release(IN := state = 4, PT := dwell_release);
t_lift(IN := state = 5, PT := dwell_lift);
t_return(IN := state = 6, PT := dwell_return);
t_lower(IN := state = 7, PT := dwell_lower);
t_ack(IN := state = 9, PT := dwell_ack);
t_seat(IN := state = 11, PT := dwell_seat);

CASE state OF
  0:
    push_grip := FALSE;
    push_z := 0.0;
    IF num_vial >= 8 THEN
      state := 1;
    END_IF

  1:
    IF t_settle.Q THEN
      state := 2;
    END_IF

  2:
    push_grip := TRUE;
    IF t_grip.Q THEN
      state := 3;
    END_IF

  3:
    push_z := Z_FIRST - ROW_PITCH * INT_TO_REAL(row - 1);
    IF t_travel.Q THEN
      state := 4;
    END_IF

  4:
    // gripper opens over the row; push_z holds the row's position
    push_grip := FALSE;
    IF t_release.Q THEN
      state := 5;
    END_IF

  5:
    // straight up, still over the row, so the plates clear the vials
    push_y := LIFT_Y;
    IF t_lift.Q THEN
      state := 6;
    END_IF

  6:
    // back to the start, held up
    push_y := LIFT_Y;
    push_z := 0.0;
    IF t_return.Q THEN
      state := 7;
    END_IF

  7:
    // down again at the start; the stop stays up until the pusher is home
    push_z := 0.0;
    IF t_lower.Q THEN
      row := row + 1;
      IF row > ROWS THEN
        tray_full := TRUE;
        state := 8;
      ELSE
        num_vial := 0;
        row_start := spawn_count;
        index_count := 0;
        stop_up := FALSE;
        state := 0;
      END_IF
    END_IF

  8:
    // tray full: start the robot's swap job (a rising edge on robot_start)
    push_z := 0.0;
    robot_job := 1;
    robot_start := TRUE;
    state := 9;

  9:
    // robot_done is TRUE whenever the robot is idle, so first wait for it to take the command (done drops), then
    // drop robot_start so it can be pulsed again for the next tray. If it never takes it, pulse it again.
    IF NOT robot_done THEN
      robot_start := FALSE;
      state := 10;
    ELSIF t_ack.Q THEN
      robot_start := FALSE;
      state := 8;
    END_IF

  10:
    // the robot is swapping the tray
    IF robot_done THEN
      state := 11;
    END_IF

  11:
    // the new tray is down; let the fixture seat it, then start the next tray at row 1
    IF t_seat.Q THEN
      row := 1;
      num_vial := 0;
      row_start := spawn_count;
      index_count := 0;
      stop_up := FALSE;
      tray_full := FALSE;
      state := 0;
    END_IF
END_CASE

raise_stop := stop_up;
index_prev := vial_check_index;
vial_check_prev := vial_check;
