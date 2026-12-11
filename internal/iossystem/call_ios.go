package iosystem

import (
	"context"

	"github.com/egoist/mygo"
)

var system = mygo.Native("daytoday_system")

// Call invokes the Day to Day system plugin. Call it off the main goroutine.
func Call(ctx context.Context, method string, args, result any) error {
	return system.Call(ctx, method, args, result)
}
