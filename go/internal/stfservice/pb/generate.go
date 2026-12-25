// Package pb is vendor/STFService/wire.proto, the protocol of the STFService
// app on Android devices, compiled for Go.
//
//	go generate ./internal/stfservice/pb
package pb

//go:generate protoc --proto_path=../../../../vendor --go_out=. --go_opt=module=github.com/DaniilSmirnov/rehub/go/internal/stfservice/pb --go_opt=MSTFService/wire.proto=github.com/DaniilSmirnov/rehub/go/internal/stfservice/pb STFService/wire.proto
