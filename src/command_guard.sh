#!/bin/sh
# Team Machine command guard (src/git_guard.rs installs it as sudo, doas, su,
# osascript, diskutil, umount, emulator, xcrun, pkill and killall first on every
# agent session's PATH).
#
# root: pre-tool hooks judge the commands an agent types against the tool-call
# guards; this catches what they cannot see: a harness with no pre-command hook
# (privilege.hookless_runners), a `tm exec` shell, and a script that escalates
# inside a command. the shared policy checker applies the same guards here, so
# an `approval` guard asks the owner from this shim too.
#
# unmount: a forced unmount pulls the backing pages out from under every
# process running from that volume, and each one dies with SIGBUS. a plain
# unmount refuses while files are open, which is the check this keeps.
#
# emulator: an agent boots an android emulator only on a serial it claimed
# through scripts/sim-claim.sh (crates/tm-policy emulator_launch_refusal);
# the pre-tool hook applies the same verdict to absolute-path launches.
#
# xcrun: an agent boots an ios simulator only on a udid its session (or a
# process above the boot call) claimed through sim-claim.sh, so the claim cap
# and load admission count every booted device, xcodebuildmcp's included. it installs
# on, drives or records a real device only with a claim on its udid, xcodebuild
# included, and erases a simulator only when TM_SIM_ERASE names it.
#
# pkill, killall: a pattern inside a script reaches every process that matches it.
# here the arguments are expanded, so an empty or wrong parent pid is refused too.
name=${0##*/}
simulator_work=
refuse() {
  echo "$name: refused for this agent session: $1 (Team Machine guardrail)" >&2
  exit 1
}
forced="a forced unmount kills every process running from the volume; stop the holders that lsof +f -- <mount point> lists, then unmount without force"
case $name in
  diskutil)
    gated=no
    case $(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]') in
      unmount | unmountdisk | umount | umountdisk)
        for arg in "$@"; do
          if [ "$(printf '%s' "$arg" | tr '[:upper:]' '[:lower:]')" = force ]; then refuse "$forced"; fi
        done
        ;;
    esac
    ;;
  umount)
    gated=no
    for arg in "$@"; do
      case $arg in
        --) break ;;
        -*f*) refuse "$forced" ;;
      esac
    done
    ;;
  osascript)
    case $(printf '%s' "$*" | tr '[:upper:]' '[:lower:]') in
      *"administrator privileges"*) ;;
      *) gated=no ;;
    esac
    ;;
  xcrun)
    case "${1:-} ${2:-}" in
      "simctl boot") simulator_work=boot ;;
      "simctl bootstatus")
        for arg in "$@"; do
          case "$arg" in
            --*) ;;
            -*b*) simulator_work=boot; break ;;
          esac
        done
        ;;
      "simctl io")
        gated=no
        if [ "${4:-}" = recordVideo ]; then simulator_work=record; fi
        ;;
      xctrace\ * | "simctl erase") ;;
      "devicectl device") if [ "${3:-}" = info ]; then gated=no; fi ;;
      *) gated=no ;;
    esac
    ;;
  xcodebuild)
    # only a run on a real device needs a claim
    case "$*" in
      *id=????????-????????????????*) ;;
      *) gated=no ;;
    esac
    ;;
esac
# the check may print a priority clamp to run the real command under.
prefix=
if [ "${gated:-yes}" = yes ]; then
  prefix=$(tm _policy-check --privilege-shim "$name" "$@") || exit $?
fi

# the real binary is the first one on PATH that is not a guard (see git_guard.sh).
set -f
real=
old_ifs=$IFS
IFS=:
for dir in $PATH; do
  case $dir in */git-guard | */git-guard/) continue ;; esac
  if [ -f "${dir:-.}/$name" ] && [ -x "${dir:-.}/$name" ] && ! [ "${dir:-.}/$name" -ef "$0" ]; then
    real=${dir:-.}/$name
    break
  fi
done
IFS=$old_ifs
set +f
if [ -z "$real" ]; then
  echo "$name: not found on PATH (only the Team Machine guard at $0)" >&2
  exit 127
fi
# launchd reads the disabled list only while a simulator starts, so write it before the boot.
if [ "$simulator_work" = boot ]; then
  for arg in "$@"; do
    case $arg in
      ????????-????-????-????-????????????)
        python3 "$HOME/team-machine/scripts/sim-background-services.py" preseed "$arg" >/dev/null 2>&1 || true
        ;;
    esac
  done
fi
if [ -n "$simulator_work" ] && [ -n "${TM_SESSION:-}" ] && ! tm machine grant show >/dev/null; then
  if [ "$simulator_work" = record ]; then
    exec tm run --here --window heavy --cores 2 --wait --wait-timeout 2m -- "$real" "$@"
  fi
  exec tm run --here --window heavy --wait --wait-timeout 2m --param profile=simulator-boot -- /bin/sh -c '
    real=$1; shift
    if [ "$2" = boot ]; then
      "$real" "$@" || exit $?
      exec "$real" simctl bootstatus "$3" -b >&2
    fi
    exec "$real" "$@"
  ' simulator-boot "$real" "$@"
fi
# xcode 27 checks CoreSimulator before exec. keep its first-launch path for
# older versions and leave unfamiliar wrappers or tool selection to xcrun.
simctl_version_ge() {
  for version do
    case $version in ''|.*|*.|*..*|*[!0-9.]*|0[0-9]*|*.0[0-9]*) return 1 ;; esac
    [ "${#version}" -le 18 ] || return 1
  done
  v_cur=$1
  v_exp=$2
  while [ -n "$v_cur" ] || [ -n "$v_exp" ]; do
    c_part=${v_cur%%.*}
    e_part=${v_exp%%.*}
    if [ "$v_cur" = "$c_part" ]; then v_cur=; else v_cur=${v_cur#*.}; fi
    if [ "$v_exp" = "$e_part" ]; then v_exp=; else v_exp=${v_exp#*.}; fi
    : "${c_part:=0}" "${e_part:=0}"
    if [ "$c_part" -gt "$e_part" ]; then return 0; fi
    if [ "$c_part" -lt "$e_part" ]; then return 1; fi
  done
  return 0
}

try_direct_simctl() {
  [ -z "${SDKROOT:-}${TOOLCHAINS:-}" ] || return 1
  core_simctl=/Library/Developer/PrivateFrameworks/CoreSimulator.framework/Versions/A/Resources/bin/simctl
  core_plist=/Library/Developer/PrivateFrameworks/CoreSimulator.framework/Versions/A/Resources/Info.plist
  [ -x "$core_simctl" ] && [ -r "$core_plist" ] || return 1
  dev_dir=
  if [ -n "${DEVELOPER_DIR:-}" ]; then
    [ "${DEVELOPER_DIR#/}" != "$DEVELOPER_DIR" ] && [ -d "$DEVELOPER_DIR" ] || return 1
    dev_dir=$DEVELOPER_DIR
  elif [ -d /var/db/xcode_select_link ]; then
    old_pwd=$PWD
    if cd -P /var/db/xcode_select_link 2>/dev/null; then
      dev_dir=$PWD
      cd -- "$old_pwd" 2>/dev/null || return 1
    fi
  fi
  wrapper=$dev_dir/usr/bin/simctl
  [ -n "$dev_dir" ] && [ -x "$wrapper" ] && [ -r "$wrapper" ] || return 1
  exp_ver=
  last_line=
  {
    IFS= read -r line || return 1
    case $line in '#!/bin/bash'|'#!/bin/sh') ;; *) return 1 ;; esac
    while IFS= read -r line || [ -n "$line" ]; do
      case $line in
        EXPECTED_VERSION=\"*\")
          exp_ver=${line#EXPECTED_VERSION=\"}
          exp_ver=${exp_ver%\"}
          ;;
      esac
      last_line=$line
    done
  } < "$wrapper"
  [ "$last_line" = "exec \"$core_simctl\" \"\${@}\"" ] || return 1
  while IFS= read -r line; do
    case $line in
      *"<key>CFBundleVersion</key>"*)
        IFS= read -r line || return 1
        case $line in *"<string>"*"</string>"*) ;; *) return 1 ;; esac
        cur_ver=${line#*"<string>"}
        simctl_version_ge "${cur_ver%%"</string>"*}" "$exp_ver"
        return $?
        ;;
    esac
  done < "$core_plist"
  return 1
}

if [ "$name" = xcrun ] && [ "${1:-}" = simctl ] && [ "$real" = "/usr/bin/xcrun" ] && try_direct_simctl; then
  shift
  DEVELOPER_DIR=$dev_dir
  export DEVELOPER_DIR
  # shellcheck disable=SC2086 # the clamp is a fixed word list from the check
  exec $prefix "$core_simctl" "$@"
fi
# shellcheck disable=SC2086 # the clamp is a fixed word list from the check
exec $prefix "$real" "$@"
